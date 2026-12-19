# Project instructions

## User's standing requirements

- Build an independent Avon shipping application based on the useful workflows and layout patterns of app.eshipz.com. Improve usability and weak functionality. Use original or appropriately licensed assets; do not copy proprietary APIs or assets.
- Target a working small-scale local application by the end of the five stages in docs/five-stage-roadmap.md. Hosting and public deployment are excluded until explicitly requested.
- Use the installed Ponytail skill throughout implementation, architecture decisions, refactoring and fixes, even when not mentioned in subsequent prompts. Prefer simple maintainable solutions without sacrificing required features, validation, accessibility or security.
- Per the user's latest instruction, defer CodeRabbit until immediately after production Phase 5 (P5). Skip interim CodeRabbit reviews, including the pending P1 follow-up. Keep Ponytail, local reviews and automated checks in every phase. After P5 review the cumulative changes from cb55cfe with CodeRabbit, resolve relevant issues, rerun checks and report actual review status or blockers.
- Each stage needs working behavior, appropriate checks and a clear completion report. Distinguish actual external integrations from simulated carrier responses.
- Current authorization: Stage 7 local implementation and validation are authorized. Stages 1–6 were committed and pushed. Keep the existing SQLite database. Stage 7 commit/push is authorized by the user on 22 November 2026. Hosting and external carrier connections require a separate request. The user has no Blue Dart API documentation yet; Blue Dart is the first future carrier. Customer isolation remains mandatory. See docs/phase-6-and-7.md for the agreed extension scope.
- Keep credentials, customer records and session tokens out of source control.

## Planning references

- Production readiness follows docs/production-roadmap-antigravity.md (P1–P5). Neon and Hydrogen act as one Antigravity team. Each authorized phase runs strictly in sequence. Codex completes Step 1 and stops. Antigravity completes Step 2 and stops. Codex resumes for Step 3 only after the handoff. Never work concurrently. After every completed phase, commit and push its reviewed changes to GitHub, verify the remote SHA and report integration status. Planning alone does not start a phase or authorize hosting or live carrier calls.

- docs/reference-audit.md: inspected reference features and known access gaps.
- docs/five-stage-roadmap.md: current five-stage delivery sequence; supersedes the earlier build plan's phase order and hosting suggestions.
- docs/build-plan.md: candidate technical options, subject to the current roadmap and Ponytail simplicity review.
