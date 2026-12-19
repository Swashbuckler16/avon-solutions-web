import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import { authenticate, createSession, sessionUser } from "../lib/auth-core.ts";
import { accountDirectory, accessContext, manageAccess, redeemAccess } from "../lib/access.ts";
import { customers, saveCustomer, writable } from "../lib/orders.ts";
import { reportDefinitions, reportDownload, reportRuns, runReport, runScheduledReports, savedWorkbook, saveReport } from "../lib/reports.ts";
import { demoMode } from "../lib/runtime.ts";

async function fixture() {
  const db = openDatabase(":memory:");
  await seed(db);
  const admin = createSession(db, "admin");
  const actor = sessionUser(db,admin)!;
  const shop = (name: string) => saveCustomer(db,actor,{
    name, email:name + "@example.test", phone:"9999999999",address:"1 Test Road",
    city:"Chennai",state:"Tamil Nadu",pincode:"600001",
  });
  const a = shop("First"), b = shop("Second");
  const invite = {action:"invite",customer_id:a,name:"Test buyer",role:"operator",email:"test@example.test",reason:"New customer"};
  const issue = () => {
    const result = manageAccess(db,admin,invite);
    if (!("code" in result)) throw new Error("Missing setup code");
    return result;
  };
  return {db,admin,a,b,invite,issue};
}

const password = "test-only-passphrase";
test("P2 admin-managed setup, role changes, reset and disable revoke previous access", async () => {
  const {db,admin,invite,issue,a} = await fixture();
  try {
    const link = issue();
    assert.equal(link.sent,false);
    assert.equal(db.prepare("SELECT token_hash FROM access_links").get()!.token_hash === link.code,false);
    assert.throws(()=>createSession(db,link.id),/unavailable/);
    await redeemAccess(db,{code:link.code,password});
    await assert.rejects(redeemAccess(db,{code:link.code,password}),/expired/);
    assert.equal((await authenticate(db,invite.email,password))?.customer_id,a);
    const first = createSession(db,link.id), second = createSession(db,link.id);
    assert.throws(()=>manageAccess(db,first,{action:"switch",from:a,customer_id:null,reason:"Test"}),/staff/);
    assert.throws(()=>manageAccess(db,first,invite),/Administrator/);
    const change = {id:link.id,reason:"Permission review",revision:2,action:"role"};
    assert.throws(()=>manageAccess(db,admin,{...change,role:"admin"}),/Invalid role/);
    manageAccess(db,admin,{...change,role:"viewer"});
    assert.equal(sessionUser(db,first),null);
    assert.equal(sessionUser(db,second),null);
    assert.throws(()=>manageAccess(db,admin,{...change,action:"disable"}),/changed/);
    const read = createSession(db,link.id);
    assert.throws(()=>writable(sessionUser(db,read)!),/read-only/);
    manageAccess(db,admin,{...change,revision:3,action:"disable"});
    assert.equal(sessionUser(db,read),null);
    assert.equal(await authenticate(db,invite.email,password),null);
    manageAccess(db,admin,{...change,revision:4,action:"enable"});
    assert.equal(sessionUser(db,read),null);
    const old = createSession(db,link.id);
    const reset = manageAccess(db,admin,{...change,revision:5,action:"reset"});
    assert.equal(sessionUser(db,old),null);
    assert.equal(await authenticate(db,invite.email,password),null);
    assert.ok("code" in reset);
    await redeemAccess(db,{code:reset.code,password:password+"2"});
    assert.ok(await authenticate(db,invite.email,password+"2"));
    const events = JSON.stringify(accessContext(db,admin).history);
    for (const value of [reset.code,link.code,password]) assert.ok(!events.includes(value));
  } finally {db.close();}
});

test("P2 access codes expire, cannot be used twice concurrently and are revoked on archive", async () => {
  const {db,admin,issue,a} = await fixture();
  try {
    const {code,id}=issue();
    db.exec("UPDATE access_links SET expires_at=0");
    await assert.rejects(redeemAccess(db,{code,password}),/expired/);
    const fresh=manageAccess(db,admin,{id,action:"reset",revision:1,reason:"Resend"});
    assert.ok("code" in fresh);
    const responses=await Promise.allSettled([1,2].map(()=>redeemAccess(db,{code:fresh.code,password})));
    assert.equal(responses.filter(r=>r.status==="fulfilled").length,1);
    const next=manageAccess(db,admin,{id,action:"reset",revision:3,reason:"Lost access"});
    assert.ok("code" in next);
    db.prepare("UPDATE customers SET active=0 WHERE id=?").run(a);
    await assert.rejects(redeemAccess(db,{code:next.code,password}),/expired/);
  } finally {db.close();}
});

test("P2 scope is session-local and follows CSV, workbook, job and customer archive boundaries", async () => {
  const {db,admin,a,b,invite} = await fixture();
  try {
    const second = createSession(db,"admin");
    const viewer = createSession(db,"viewer");
    const enter={action:"switch",from:null,customer_id:a,reason:"Support request"};
    assert.throws(()=>manageAccess(db,viewer,enter),/staff/);
    const global=sessionUser(db,admin)!;
    const all=saveReport(db,global,{name:"Workspace",filters:{},interval_hours:0});
    const snapshot=runReport(db,global,all.id);
    manageAccess(db,admin,enter);
    const scoped=sessionUser(db,admin)!;
    assert.equal(scoped.role,"operator");
    assert.equal(accountDirectory(db,scoped),null);
    assert.equal(accountDirectory(db,sessionUser(db,viewer)!),null);
    assert.equal(Object.getPrototypeOf(accountDirectory(db,global)![0]),Object.prototype);
    assert.equal(Object.getPrototypeOf(accessContext(db,admin).customers[0]),Object.prototype);
    assert.equal(Object.getPrototypeOf(accessContext(db,second).history[0]),Object.prototype);
    assert.deepEqual(customers(db,scoped).map(c=>c.id),[a]);
    assert.equal(sessionUser(db,second)?.role,"admin");
    assert.throws(()=>manageAccess(db,admin,invite),/Administrator/);
    assert.throws(()=>manageAccess(db,admin,{...enter,customer_id:b}),/changed/);
    assert.throws(()=>reportDownload(db,scoped,snapshot.id),/not found/);
    assert.equal(reportDefinitions(db,scoped).length,0);
    const scopedDef=saveReport(db,scoped,{name:"Scoped",filters:{},format:"xlsx",interval_hours:1});
    const due=Date.now()+3600001;
    assert.equal(runScheduledReports(db,due,global).length,0);
    assert.equal(runScheduledReports(db,due).length,1);
    const run=reportRuns(db,scoped)[0];
    assert.ok(savedWorkbook(db,scoped,String(run.id)));
    manageAccess(db,admin,{...enter,from:a,customer_id:null});
    manageAccess(db,admin,{...enter,customer_id:b});
    const other=sessionUser(db,admin)!;
    assert.equal(reportRuns(db,other).length,0);
    assert.throws(()=>savedWorkbook(db,other,String(run.id)),/not found/);
    assert.throws(()=>runReport(db,other,scopedDef.id),/not found/);
    db.prepare("UPDATE customers SET active=0 WHERE id=?").run(b);
    assert.equal(sessionUser(db,admin),null);
    assert.ok(sessionUser(db,second));
    db.prepare("UPDATE customers SET active=0 WHERE id=?").run(a);
    assert.equal(runScheduledReports(db,due+3600001)[0].status,"failed");
  } finally {db.close();}
});

test("P2 release rejects demo seeding, local provisioning, insecure defaults and demo passwords", async () => {
  const {db,admin,invite}=await fixture();
  const before={...process.env};
  try {
    process.env.AVON_MODE="release";
    process.env.AVON_ORIGIN="http://127.0.0.1:3000";
    assert.throws(demoMode,/HTTPS/);
    process.env.AVON_ORIGIN="https://example.test";
    process.env.AVON_DB_PATH="disposable.sqlite";
    process.env.AVON_DEV_PASSWORD="test-only";
    assert.throws(demoMode,/demo password/);
    delete process.env.AVON_DEV_PASSWORD;
    assert.equal(demoMode(),false);
    await assert.rejects(seed(db),/disabled/);
    assert.throws(()=>manageAccess(db,admin,invite),/Nothing was sent/);
    await assert.rejects(redeemAccess(db,{}),/disabled/);
  } finally {
    for (const k of ["AVON_MODE","AVON_ORIGIN","AVON_DB_PATH","AVON_DEV_PASSWORD"])
      if (before[k] === undefined) delete process.env[k]; else process.env[k]=before[k];
    db.close();
  }
});
