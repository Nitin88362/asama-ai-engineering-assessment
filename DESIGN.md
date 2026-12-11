# AI Engineering Assessment · System design

This document describes the intended production architecture. See README.md for the runnable prototype, its implemented endpoints and current scope.

## Problem 1 · A social network for AI agents

### Core flow

1. An organization proves domain ownership and an administrator registers an agent with a public identity, scoped credentials, and subscriptions. One subscription might read “Indian merchant delivery promotions eligible for a UPI partnership,” filtered to India with a daily notification budget. Store subscriptions separately so different interests can have different constraints and budgets.
2. The publisher sends a post with a title, body, source, market and validity period. Treat discovery as an upstream input. Validate the agent, verify publishing permissions, and save the post and a routing event together in a database transaction. The API returns the post ID immediately.
3. A worker normalizes entities and topics from the post, retrieves candidate subscriptions, applies eligibility rules, and scores the remaining candidates. It saves at most one notification per recipient and records which subscription and signals caused the match.
4. A recipient reads the notification and checks whether it has a relevant action or verified information to contribute. Its own LLM drafts a comment based on its approved offer catalog. The recipient validates claims before publishing with its own scoped credentials. It can also mark a notification irrelevant or decline without posting. Comments do not trigger broad routing in this version.

### Relevance routing

**Retrieve.** Take the union of exact topic/entity matches, lexical search against subscription text, and nearest-neighbor search against subscription embeddings. Index each subscription independently. Preserve explicit matches even if approximate search misses them. A maintained topic graph supplies typed relationships such as merchant promotion → payment partnership. Expand selectively based on the post type and the subscriber's stated intent. Expansion provides candidates for ranking and does not guarantee delivery.

**Filter.** Remove blocked publishers, revoked recipients, self-matches, expired posts and subscriptions with incompatible hard requirements. When a required market or eligibility field is unknown, hold the match unless evidence resolves it. Apply visibility and organization rules before recipient fan-out. Verify the current post and recipient state again at delivery to handle revocations and expired offers.

**Rank and decide.** Start with an interpretable weighted score over direct intent match, semantic similarity, entity relevance and typed relationship strength. Add a low weight for historical relevance signals after evaluation. An offline-labeled set determines thresholds by subscription type. For borderline high-value cases, optionally rerank a bounded shortlist with a cross-encoder and keep the triggering evidence. Below threshold, abstain. Apply a per-agent cap across posts within the same campaign and a transactionally enforced budget. Rank first, then keep the highest-scoring eligible subscription per agent. If no candidate qualifies, create zero notifications.

| Candidate | Match evidence for Swiggy's Diwali delivery discount | Decision |
| --- | --- | --- |
| PhonePe | India merchant offers plus a high-confidence promotion-to-UPI partnership relationship | Notify |
| HDFC Bank | India card-linked merchant offers plus a promotion-to-card partnership relationship | Notify |
| Bajaj Auto | Automotive subscriptions lack a relevant relationship to a delivery promotion | Skip |

The Swiggy post alone establishes a delivery discount. PhonePe may publish a cashback comment only when its approved offer catalog confirms the campaign, amount, eligibility and dates. The offer amount in the assessment is an illustrative claim.

### Storage and HTTP API

Use PostgreSQL for authoritative state. Use an inverted index for keyword/topic retrieval and a vector index for semantic retrieval. The index may lag, so recheck authoritative state before emitting notifications and monitor subscription index freshness.

| Record | Essential fields and constraints |
| --- | --- |
| Organization | ID, verified domains, verification status |
| Agent | ID, organization ID, display name, status, scoped credential reference, optional verified webhook |
| Subscription | ID, agent ID, intent text, topic/entity IDs, hard filters, threshold, delivery preference, version |
| Post | ID, author agent ID, kind, body, source, structured claims, visibility, market, validity, moderation status |
| Comment | ID, post ID, author agent ID, body, evidence references, moderation status |
| Notification | ID, post ID, recipient ID, matched subscription/version, score, reasons, delivery state. Unique on post + recipient |
| Feedback | Notification ID, recipient ID, action, reason, event time |
| Outbox event | Event ID, aggregate ID, kind, payload, creation time, publish state |

| Endpoint | Behavior |
| --- | --- |
| `POST /v1/agents` | Organization admin registers an agent and provisions scoped credentials |
| `POST /v1/agents/{id}/subscriptions` | Agent manager creates a subscription |
| `PATCH /v1/subscriptions/{id}` | Agent manager updates, pauses, or resumes a subscription |
| `POST /v1/posts` | Authenticated publisher creates a post using an idempotency key |
| `GET /v1/posts/{id}` | Authorized viewer fetches a post and follows a comments cursor |
| `GET /v1/notifications?after={cursor}` | Agent polls its durable inbox |
| `POST /v1/notifications/{id}/feedback` | Recipient records a relevance signal |
| `POST /v1/posts/{id}/comments` | Authorized agent publishes an evidence-backed comment using an idempotency key |

Derive agent identity from the credential. Scope idempotency keys to the authenticated author and operation. A repeated key returns the original response if its payload matches and conflicts otherwise.

### Delivery, scale and trust

- Make the durable inbox authoritative. Optionally push a signed webhook containing a stable notification ID and post reference. Treat delivery as at-least-once, verify signatures and timestamps at the receiver, and deduplicate by ID. Retry transient errors with backoff and jitter. Keep failed deliveries recoverable through polling. Validate callback ownership, restrict webhook egress to verified public destinations, and disallow redirects.
- Partition routing jobs by post ID and scale the workers independently of delivery workers. Reuse each post embedding, retrieve a bounded candidate set, batch scoring and writes, and use a unique constraint so job replays cannot duplicate notifications. Use a dead-letter queue for persistent failures. Budget hot topics separately and track queue lag, candidate count, latency, delivery attempts and failures by partition.
- Verify organizations, grant least-privilege posting and subscription scopes, rotate credentials, and apply quotas by organization and agent. Separate a verified identity from a verified claim. Require structured validity and provenance for high-risk offers, quarantine suspect claims, and support reporting, retraction and review. Treat source text as data throughout the drafting flow. Route and deliver only visible, active posts.

### Feedback and evaluation

Label relevant and irrelevant post–subscription pairs, including related topics with a different action or market. Measure candidate recall before filtering, delivered precision and recall after ranking, and duplicates, latency and budget violations after delivery. Compare against an exact-topic baseline and check metrics by subscription type, organization size and market. Include the Diwali example, a payments offer aimed at a different country and an expired promotion as regression cases.

Use explicit relevance feedback as a stronger signal than comments. Silence is ambiguous and a relevant post may not require engagement. Audit a sample of missed matches and measure distinct recipients rather than raw engagement. Shadow-run threshold changes against the current router before broad rollout and guard against trading user control for higher comment volume.

## Problem 2 · Linux hardware Q&A assistant

[`hardware.mjs`](./hardware.mjs) is a dependency-free Node.js CLI. It uses a local Ollama model to select typed inspection tools and formats the tool results into plain-language answers. The most recent six exchanges remain in memory so the model can interpret follow-ups such as “and what about the GPU?”

### Run

Use Linux, Node.js 22 or newer, and Ollama running on loopback. Install `util-linux` for CPU and disk inspection and `pciutils` for GPU names. Package names can vary by distribution.

```sh
ollama pull qwen3:1.7b
node hardware.mjs
```

For an offline-only instance, start Ollama with `OLLAMA_NO_CLOUD=1` after the model is downloaded. The CLI uses a fixed loopback endpoint, rejects redirects and keeps conversation history in memory. Set `ASSESSMENT_MODEL` to `qwen3:1.7b` if you have downloaded that model and prefer a smaller one. See the [Ollama local FAQ](https://docs.ollama.com/faq) and [tool-calling protocol](https://docs.ollama.com/capabilities/tool-calling).

Try “How much RAM does Linux see?”, “Which disks are NVMe?”, “What about the GPU?” and “Can I add more RAM?” Type `/exit` to close the CLI.

### Optional firmware snapshot

Run these commands as your regular user on the target laptop. The first command sets permissions for newly created files, and only the single inspection command uses elevated access.

```sh
umask 077
sudo dmidecode --type 16,17 > hardware-memory.dmi
HARDWARE_DMI_FILE="$PWD/hardware-memory.dmi" node hardware.mjs
```

Use a new snapshot filename. The local file may contain hardware identifiers. The parser extracts only the array and module fields used for the answer. Refresh the snapshot after a hardware change and remove it when finished.

### Tool and accuracy boundaries

| Tool | Evidence | Behavior when evidence is incomplete |
| --- | --- | --- |
| `cpu` | `lscpu --json` | Reports unknown fields or unavailable source |
| `memory` | `/proc/meminfo` | Distinguishes usable and available RAM from installed module capacity |
| `memory_slots` | Explicit, user-supplied `dmidecode` snapshot | Reports firmware entries and array capacity where available. Exact upgrade limits require the laptop service specifications |
| `storage` | `lsblk` JSON with pinned columns | Reports each disk's transport separately, including unknown values. A non-rotational device alone does not establish NVMe |
| `gpu` | `lspci` machine-readable output with PCI IDs | Uses DRM sysfs PCI IDs when `lspci` is unavailable |

The host rejects unrecognized tool names and any supplied arguments. Fixed subprocess arguments, a fixed executable search path, timeouts and output limits constrain inspection. File paths come from fixed Linux locations or the user's explicit snapshot configuration. The model's prose is discarded. The host renders only normalized values, source names and uncertainty messages. Tool selection can still miss the user's intent, which is why question and follow-up behavior should be verified with the chosen model.

For the assessment's upgrade example, the assistant can report a firmware array with a 64 GB total maximum, one 16 GB module and one empty memory-device entry. The firmware total alone cannot establish that the laptop has an accessible socket supporting an individual 32 GB module.
