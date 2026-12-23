// Register before the App Router. Its popstate handler can unmount a dirty
// editor before a listener installed by the editor itself gets to run.
window.addEventListener("popstate", (event) => {
  const check = new Event("avon:before-history-restore", { cancelable: true });
  if (!window.dispatchEvent(check)) event.stopImmediatePropagation();
});
