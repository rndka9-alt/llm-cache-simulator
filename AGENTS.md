# Project instructions

- Keep the simulator independent from RisuAI globals, plugin storage, and provider request code.
- Expose public APIs through explicit named exports in each directory's `index.ts`.
- Treat versioned policy presets as frozen baselines. Add a new preset version instead of silently changing an existing one.
- Keep policy planning pure. Storage lifecycle adapters belong outside versioned planner presets.
- Run `npm run verify` before committing.
