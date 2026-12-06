# Product-owner no-deploy disposition: Blender MCP Stage 2A

## Decision

No production deployment is selected for this increment. The committed product plan marks **Hosted Delivery** as “Not in scope for this increment.” This lane integrated local authoring and Dev-only MCP support; it did not change a production artifact, run a Cloudflare deployment, or perform a remote migration. This report records the path-by-path no-deploy decision for the exact source candidate below.

Rollback was not invoked because no production state changed. The previous deployed SHA remains the production baseline; a future release must bind its exact predecessor through the production owner workflow before any deployment or rollback.

## Exact source and Dev evidence

- Repository: `github.com/huijoohwee/agentic-graph`
- Source lane: `agent/device-0232231d4a19/blender-mcp-p0`
- Lane head: `af70fc5c39cbd6ba73b8a14c69121a073e4e35f1`
- Pull request: [#2245](https://github.com/huijoohwee/agentic-graph/pull/2245)
- Integrated candidate: `659a33503d5a79846943a1cccffdab81c4d658c5`
- Candidate digest: `a24001f088f30d335a878a3bcb7b764495cabc8423b05c59465f1e4641637631`
- PR Integration Gate: run [47646798753](https://github.com/huijoohwee/agentic-graph/actions/runs/47646798753), passed for the exact lane head.
- Protected main push Integration Gate: run [47647632289](https://github.com/huijoohwee/agentic-graph/actions/runs/47647632289), passed for the integrated candidate.
- Dev readback: `npm run turn:end -- --json` reported the exact integrated revision at `http://127.0.0.1:5173/`; Apex, storage, and storage proxy probes each returned HTTP 200. This is local Dev evidence, not production evidence.

## Path-by-path production artifact classification

The following are all eight paths in the source lane diff. Each is excluded from the product artifact for this increment.

| Exact changed path | Owner and artifact boundary | Disposition |
|---|---|---|
| `docs/documents/prd-tad-adr-mvp-gtm-blender-mcp.md` | Planning document. `scripts/pages-mirror-sync.mjs` publishes the built `canvas/dist` files and explicit root-managed files; `scripts/runtime-docs-sources.mjs` admits only the pinned OS documents, explicit `GRAPH_DOC_PATHS`, and one named workspace seed. This PRD is in none of those inputs. | `docs/documents/prd-tad-adr-mvp-gtm-blender-mcp.md` is excluded from the product artifact. |
| `mcp/__tests__/external-tool-blender-runtime.test.mjs` | Local test fixture; tests are not copied into the Pages or mirror artifact. | `mcp/__tests__/external-tool-blender-runtime.test.mjs` is excluded from the product artifact. |
| `mcp/external-tool-approval.js` | Approval helper for the local MCP host and Vite Dev handoff. Its Vite handoff bridge is only loaded by the serve-only plugin path. | `mcp/external-tool-approval.js` is excluded from the product artifact. |
| `mcp/external-tool-blender-runtime.js` | Local `stdio` Blender host runtime, reached through the MCP server and serve-only Dev bridge. | `mcp/external-tool-blender-runtime.js` is excluded from the product artifact. |
| `mcp/external-tool-gateway-contract.js` | Local MCP capability contract used by the MCP server and Dev bridge. | `mcp/external-tool-gateway-contract.js` is excluded from the product artifact. |
| `mcp/external-tool-gateway-runtime.js` | Local MCP runtime imported by the Vite bridge whose plugin declares `apply: 'serve'`; the Pages sync copies compiled `canvas/dist`, not Vite server plugins or the `mcp` source tree. | `mcp/external-tool-gateway-runtime.js` is excluded from the product artifact. |
| `mcp/external-tool-profile-registry.js` | Local MCP profile registry consumed by the local runtime; not a production Pages or mirror entry. | `mcp/external-tool-profile-registry.js` is excluded from the product artifact. |
| `mcp/external-tool-session.js` | Local MCP transport/session owner used by the `stdio` runtime; not a production Pages or mirror entry. | `mcp/external-tool-session.js` is excluded from the product artifact. |

The production mirror staging allowlist in `scripts/production-mirror-artifact-entries.mjs` does not stage repository `docs/` or `mcp/`. The Pages sync reads the Canvas build output and named generated sources, while `canvas/viteExternalMcpBridge.ts` declares `apply: 'serve'` and its plugin is omitted from the Vite `build` command. No listed source path enters the built Pages bundle, Worker artifact, published mirror, or the explicit D1 document-source inventory.

This report is itself evidence metadata under `docs/reports/`; `scripts/production-mirror-artifact-entries.mjs` does not stage that path, so `docs/reports/blender-mcp-p0-no-deploy.md` is excluded from the product artifact.

## Boundary evidence

The following committed source digests bind the artifact-boundary observations used above:

- `scripts/production-mirror-artifact-entries.mjs`: `1d9f1fcc74acd60df40e9ac0a32dc4bbfad12bb57ecc102b21ca540b1ede2699`
- `scripts/pages-mirror-sync.mjs`: `6e46565ab14e93c6669fc9a119f9f516dfef3fb518495561581c007429091425`
- `scripts/runtime-docs-sources.mjs`: `87b3c075777dafd38d89220af60db37cfbf6b980c1003ed46c95a5dda676748e`
- `canvas/viteExternalMcpBridge.ts`: `7b2bb2101d3d310ac61140ce03134704541a8f69f80c4fb6b83a108e12829733`
- `.agentic-os-flight.json`: `7fd607415870ffba67e1e6dce407576e363065804da074f91ded4b9385a42af2`

The feature PRD records the hosted-delivery boundary as “Not in scope for this increment.” Any later production release remains a separate owner-authorized operation with its own exact candidate, deployment, runtime readback, and rollback-predecessor evidence.
