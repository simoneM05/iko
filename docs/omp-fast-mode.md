# OMP Fast mode

In the model menu of the chat composer, pick OMP and then an explicit `openai-codex/…` model. The lightning button to the left of the reasoning effort area ("Fast mode") controls Fast; the reset button to its right ("Reset speed setting") restores the OMP setting:

- Click reset to restore the OMP setting: no override is passed, and the CLI keeps its own default (the lightning button tooltip then reads "Use CLI setting").
- Turn the lightning button off ("Disable Fast") for standard speed: the next send passes `--service-tier default`.
- Turn the lightning button on ("Enable Fast") for Fast: the next send passes `--service-tier priority`, and the composer's model button shows Fast.

The setting is stored in this app's `ompOpenaiServiceTier` field and applies to OMP Codex requests sent afterwards from any session. By default there is no override; OMP's global configuration is never rewritten, and reasoning effort is not changed. A reply that is already being generated is not affected by switching. When you switch to another provider (including `openai/…` API models) or to the CLI default model, the app does not send this override and does not show the Fast control (its tooltip reads "Select a Codex model to configure Fast."); the existing reasoning depth control stays as it is.

Fast consumes more quota or costs more; actual support and speed depend on the model, the account and the server. The Fast label in the UI shows the request preference, not confirmation that the server processed the request at that tier.

This requires an OMP version that supports `--service-tier`; this was checked against the CLI help of local version 18.1.14. If an older CLI rejects the flag, sending shows an error; click reset to go back to launching without an override, or upgrade OMP. No paid model requests were made to verify the feature.

Verification covers: the three tier values, settings compatibility and saving, independence from reasoning effort, provider and engine isolation, and the real send path using a fake OMP process. Frontend tests cover selection, the saving state and save failure ("Could not save. Speed setting is unchanged; please retry.").

## Protocol boundary for reasoning parameters

Pi/OMP reasoning levels are passed to the CLI unchanged via `--thinking` and the RPC `set_thinking_level`; the CLI builds the request according to the actual model and provider protocol. The app's prompt bridge no longer adds reasoning fields. For example, Codex Responses uses `reasoning.effort` and cannot also carry the top-level Chat Completions `reasoning_effort`; Anthropic and Google native thinking configuration is also handled by the CLI. This fixes the `Unsupported parameter: reasoning_effort` error caused by generic field injection since 1.0.6, without requiring a lower setting than `xhigh` and without changing Fast's `service_tier` behavior.

Protocol regression (run from `apps/desktop`): `node --experimental-strip-types --test tests/pi-request-payload.test.ts`. Local verification also used the Codex request module of OMP 18.2.10, sending to a loopback validation endpoint: the old bridge triggered the parameter rejection, while after the fix `reasoning.effort=xhigh` is kept and the SSE response completes. This is not end-to-end verification against a live account or the packaged desktop app.
