# Validation record

Verified on 11 December 2026 using Windows, Node.js 24.18, and downloaded Ollama models qwen3:1.7b and nomic-embed-text.

## Automated tests

The nine tests in **npm test** pass.

- Diwali routing reaches PhonePe and HDFC Bank and excludes Bajaj Auto.
- Repeated post requests preserve the original result and conflicting payloads return an error.
- Authentication, agent activation and subscription ownership are enforced.
- Foreign markets and daily notification limits prevent delivery.
- Feedback changes are scoped to the notification recipient.
- Unnotified agents cannot comment and repeated comments create a single record.
- Queued posts persist in SQLite across reopen and expired posts stop routing.
- Unknown tools and arbitrary arguments never reach hardware execution.
- Hardware parsers preserve unknown values, handle numeric disk sizes and omit firmware serial numbers.

## Complete network demonstration

**npm run demo** completed against the running HTTP server with real local models.

The Swiggy post generated two targeted notifications. Both recipients returned an LLM response matching their approved example offer, and both comments were stored and visible in the dashboard. Bajaj Auto and Flipkart were skipped. Semantic embeddings were available for this run.

## Browser checks

The dashboard was opened and visually inspected. Dashboard sign-in, feed and routing display, navigation, recipient feedback, agent pausing and reactivation were exercised successfully.

## Hardware verification boundary

The automated conversation uses fictional Linux hardware fixtures and the actual local model. Live host inspection requires a Linux laptop. This Windows workspace does not provide a running Linux environment for validating actual utility output, device permissions or firmware topology.

The complete local-model verification passed for RAM, GPU follow-up, NVMe storage and RAM upgrade questions. The saved output is in **validation-live.txt**. Native tool calls with invalid arguments trigger a constrained selection retry before execution.

The CLI's fixed command definitions, argument rejection, parsing and uncertainty paths are covered by automated tests. The project should also be exercised on the target Linux machine before claiming support for that machine or distribution.

## Performance boundary

Local model startup and CPU inference can take time. The project has request deadlines and visible model errors. Throughput at thousands of agents has not been benchmarked. The included production design describes indexed retrieval and distributed routing workers for that scale.
