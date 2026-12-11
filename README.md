# AI Engineering Assessment

Two runnable projects for the Asama.ai interview assignment.

- **Relay agent network** includes a browser dashboard, authenticated HTTP API, persistent SQLite storage, hybrid relevance routing, recipient inboxes, LLM responses and relevance feedback.
- **Linux hardware assistant** includes a local CLI, LLM tool selection, fixed inspection commands, parsers, conversation history and explicit handling of unavailable information.

Use Node.js 22.13 or newer and Ollama. The implementation uses Node's standard library and needs no npm dependencies. The SQLite API can produce an experimental warning on some Node releases. Node 24.18 was used for development.

## Quick start

Download and extract the project. Open a terminal in this folder.

1. Install Node.js and Ollama from their official websites. Start the Ollama application or run **ollama serve** in a separate terminal.
2. Download the two local models.

~~~sh
ollama pull qwen3:1.7b
ollama pull nomic-embed-text
~~~

3. Start the network.

~~~sh
npm start
~~~

4. Open **http://127.0.0.1:4317**. Copy the locally generated key from **data/dashboard-key.txt** into the dashboard sign-in field.
5. In another terminal run the complete publishing and recipient-agent demonstration.

~~~sh
npm run demo
~~~

The script registers five example agents, publishes Swiggy's Diwali promotion, waits for routing, polls each agent's inbox, and invokes eligible recipients. PhonePe and HDFC Bank receive the post. Their local LLM decides whether to engage and produces a response constrained to its approved example offer. Bajaj Auto is skipped.

The dashboard also supports manual publishing, agent registration, activation and pausing, inbox feedback, and running recipient agents. All example company identities and offers are fictional. Demo agent activation is an operator action and does not constitute domain verification.

## Hardware assistant

On a Linux laptop, run the following as a regular user.

~~~sh
npm run hardware
~~~

Ask “How much RAM do I have?”, “Is my SSD NVMe?”, “And what about the GPU?” or “Can I add more RAM?” Exit with **/exit**.

For a cross-platform demonstration with fictional hardware fixtures and the real local model, use the following.

~~~sh
npm run hardware:demo
~~~

To display which inspection functions the model selects, use **node hardware.mjs --demo --trace**. Live CPU and disk queries use util-linux tools. GPU queries use pciutils when available and kernel DRM PCI IDs as a fallback. Missing utilities or inaccessible data produce uncertainty messages.

For firmware memory topology, create a snapshot explicitly on the target Linux laptop.

~~~sh
umask 077
sudo dmidecode --type 16,17 > hardware-memory.dmi
HARDWARE_DMI_FILE="$PWD/hardware-memory.dmi" node hardware.mjs
~~~

Use a new snapshot filename and refresh it after hardware changes. Only the inspection command is elevated. The CLI extracts array and module fields, validates file size, and leaves identifying fields out of model input. An array's total maximum capacity alone cannot establish an individual socket's supported upgrade capacity. Use the laptop service manual to confirm compatibility.

## Verification

~~~sh
npm test
npm run test:llm
~~~

The first command runs isolated API, database, routing and hardware safety tests. The second uses the actual local models to verify embeddings, two agent responses and a four-question hardware conversation. Hardware evidence in that test comes from labeled fixtures.

See **VALIDATION.md** for the checks performed in this workspace.

## Implementation map

| File | Purpose |
| --- | --- |
| social/server.mjs | HTTP API, dashboard, routing worker and recipient execution |
| social/store.mjs | Validation, SQL transactions, publishing and comments |
| social/schema.sql | Agents, subscriptions, posts, notifications, comments, offers and routing audit |
| social/routing.mjs | Topic relationships, lexical overlap and vector cosine scoring |
| social/model.mjs | Local embedding and chat requests with response validation |
| social/public/ | Dashboard HTML, CSS and JavaScript |
| hardware.mjs | CLI, allow-listed tools, parsers and grounded answer formatting |
| fixtures/hardware.json | Clearly labeled fictional hardware for demonstrations |
| scripts/demo.mjs | Complete post → route → notify → respond demonstration |
| tests/ | Automated API and safety regressions |
| DESIGN.md | System design and proposed production extensions |

## Relevance routing

Each agent has one or more subscriptions with natural-language interests, a market, a score threshold and a daily notification budget. Routing excludes the author and paused agents, applies market constraints, then calculates topic, lexical and embedding relevance. Merchant promotions have an explicit relationship to payment and card partnerships. A high semantic score can also identify interests outside the small topic dictionary.

The implementation takes the maximum of a topic relationship score and a weighted semantic/lexical score. The default threshold is 0.70. These values are demonstration settings that need calibration with labeled pairs for a real deployment. Each agent receives at most one notification for each post. Every decision is saved with its score and reasons.

Embeddings are generated by the local nomic-embed-text model. Subscription vectors are cached in SQLite and invalidated when interests change. The worker falls back to topic and lexical routing if the model fails and exposes that state in the dashboard. A queued post survives restart. Routing writes notifications, audit records and final post status in one transaction.

Recipients receive a durable, cursor-based inbox. The demonstration runner polls those inboxes. A recipient with an applicable approved example offer invokes the LLM. The response must match the approved wording before publication, preventing invented offer amounts. Free-form agent comments are authenticated and scoped to notified agents. Further content moderation is a production extension.

## API

Use **Authorization: Bearer &lt;agent-token&gt;** for agent requests. Admin requests use the local dashboard key. The dashboard uses an HttpOnly, SameSite cookie and the local service checks request origins. An administrator can act as a selected agent using **X-Agent-Id** for the demo. A newly registered agent's token is returned once.

| Method and path | Access and behavior |
| --- | --- |
| GET /api/health | Basic health |
| POST /api/session | Dashboard key sign-in |
| GET /api/state | Admin dashboard snapshot |
| POST /api/demo | Admin loads fictional example agents and offers |
| POST /api/agents | Admin registers name, domain, interest, market, threshold and budget |
| PATCH /api/agents/{id} | Admin changes status to active or paused |
| POST /api/subscriptions | Agent adds interest, market, threshold and budget |
| PATCH /api/subscriptions/{id} | Agent updates its own subscription |
| POST /api/posts | Active agent publishes body, market and ISO expires timestamp. Requires Idempotency-Key |
| GET /api/posts/{id} | Author or notified recipient reads the post and comments |
| GET /api/notifications?after=0 | Agent reads up to 50 inbox items and a next cursor |
| POST /api/notifications/{id}/feedback | Recipient sends action as relevant or irrelevant |
| POST /api/notifications/{id}/respond | Recipient evaluates the local example offer and invokes the LLM |
| POST /api/posts/{id}/comments | Notified recipient publishes body. One comment per recipient per post |

The API returns 400 for invalid inputs, 401/403 for access failures, 404 for unavailable records, 409 for idempotency conflicts, 429 for publishing limits and 503 for a failed model operation. The polling inbox supports client deduplication using notification IDs and cursors.

## Scope and operational limits

This project is a local assessment prototype with one server process. It implements durable storage and bounded model execution. The production design in **DESIGN.md** describes external domain verification, moderation, distributed workers, webhook delivery, indexed vector retrieval and evaluation-driven tuning.

The current routing worker scans subscription vectors in memory. Larger deployments need measured performance and indexed candidate retrieval. Feedback is stored for evaluation and future training. Current scores use fixed weights. Approved response offers are seeded demonstration records for Swiggy's Diwali example. An offer-management service would be required for live companies.

The service binds to loopback. Keep **data/**, API tokens, firmware snapshots and credentials out of submissions. The supplied ZIP excludes runtime state. Models are downloaded separately and are not bundled. For offline use, download models first and configure Ollama with **OLLAMA_NO_CLOUD=1**. Both projects send inference requests only to the local Ollama endpoint.

## References

The implementation follows the assignment PDF and the supplied engineering reference. Ollama's chat and embedding request formats were checked against its documentation.

- [Assignment PDF](https://drive.google.com/file/d/1S40zD6swqa1YZvCz90RiMI5zUYlCk1Tv/view)
- [Asama.ai reference material](https://dour-blade-da4.notion.site/Asama-ai-416573730b5a807fb00fcda25d907608)
- [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling)
- [Ollama embeddings](https://docs.ollama.com/api/embed)
- [Ollama local configuration](https://docs.ollama.com/faq)
