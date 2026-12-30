import assert from "node:assert/strict";
import test from "node:test";

import { createCostLog, validateCostLog } from "../../contracts/cost-log.schema.js";
import { buildBudgetMetersUpdate } from "../video-remix/budget-meters.js";
import { aggregateCostLogs, reportedCostUsd } from "../video-remix/cost-log.js";
import { runVideoRemixAsync } from "../video-remix/director-live-run.js";
import { runImageConsistencyCheck } from "../video-remix/image-consistency-check.js";
import { createAiGatewayImageGenerationClient, createAiGatewayVisualReviewClient } from "../video-remix/live-stage-clients.js";
import { runVisualQualityMonitor } from "../video-remix/visual-quality-monitor.js";

const PRICED = createCostLog({ model: "m", prompt_tokens: 1, completion_tokens: 1, cache_hits: 0, estimated_cost_usd: 0.02 });
const UNPRICED = createCostLog({ model: "m", prompt_tokens: 1, completion_tokens: 1, cache_hits: 0 });
const reply = (body) => async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const gateway = (body) => ({ endpoint: "https://gateway.example/chat", model: "m", fetchImpl: reply(body) });

test("the contract keeps an unknown price unknown and marks the record incomplete", () => {
  assert.equal(UNPRICED.estimated_cost_usd, null);
  assert.equal(UNPRICED.incomplete, true);
  assert.equal(validateCostLog(UNPRICED).valid, true);
  assert.equal(validateCostLog({ ...UNPRICED, incomplete: false }).valid, false);
  assert.equal(PRICED.incomplete, false);
});

test("live clients never turn a missing price or token count into a number", async () => {
  const review = { choices: [{ message: { content: JSON.stringify({ narrativeScore: 1, visualScore: 1 }) } }] };
  for (const [usage, cost, tokens] of [
    [undefined, null, "unknown"],
    [{ prompt_tokens: 3, completion_tokens: 2 }, null, 3],
    [{ prompt_tokens: 3, completion_tokens: 2, estimated_cost_usd: "free" }, null, 3],
    [{ prompt_tokens: 3, completion_tokens: 2, estimated_cost_usd: 0 }, 0, 3],
    [{ prompt_tokens: 3, completion_tokens: 2, estimated_cost_usd: 0.01 }, 0.01, 3],
  ]) {
    const client = createAiGatewayVisualReviewClient(gateway({ ...review, usage }));
    const image = createAiGatewayImageGenerationClient(gateway({ data: [{ url: "https://assets.example/a.png" }], usage }));
    for (const { costLog } of [await client.review({}), await client.reviewCandidate({}), await image.generate({})]) {
      assert.equal(costLog.estimated_cost_usd, cost);
      assert.equal(costLog.prompt_tokens, tokens);
      assert.equal(validateCostLog(costLog).valid, true);
    }
  }
});

test("a paid stage without a price has an unknown total, while the meters keep what was reported", () => {
  assert.equal(reportedCostUsd({ costLogs: [PRICED, PRICED] }), 0.04);
  assert.equal(reportedCostUsd({ costLogs: [PRICED, UNPRICED] }), null);
  assert.equal(reportedCostUsd({ costLogs: [PRICED], costLogValidationFailures: [{}] }), null);
  const entries = [
    { stageId: "research", estimatedCostUsd: 0.5, actualCostUsd: 0.5 },
    { stageId: "storyboard", estimatedCostUsd: 0, actualCostUsd: 0 },
    { stageId: "visual_review", estimatedCostUsd: null, actualCostUsd: null },
  ];
  const { spendEvents, cumulativeActualCostUsd, updatedSynchronously } = buildBudgetMetersUpdate({ modelCostLogs: entries });
  assert.equal(spendEvents[2].actualCostUsd, null);
  assert.equal(cumulativeActualCostUsd, 0.5);
  assert.equal(updatedSynchronously, true);
  assert.deepEqual(aggregateCostLogs(entries), { estimatedCostUsd: 0.5, actualCostUsd: 0.5, entryCount: 3 });
});

test("the first unpriced call holds every later paid call", async () => {
  const shots = ["one", "two"].map((shotId) => ({ shotId, imagePrompt: "p" }));
  let reviews = 0;
  const images = await runImageConsistencyCheck({
    plannedShots: shots,
    policy: { candidateCount: 2 },
    imageClient: { generate: async () => ({ assetUrl: "https://assets.example/a.png", costLog: UNPRICED }) },
    reviewClient: { reviewCandidate: async () => { reviews += 1; return { consistencyScore: 1, costLog: PRICED }; } },
  });
  assert.equal(images.ok, false);
  assert.deepEqual(images.issues.map((issue) => issue.code), ["cost_unreported"]);
  assert.equal(images.candidateProviderCalls, 2);
  assert.equal(reviews, 0);

  for (const costLog of [UNPRICED, undefined]) {
    const quality = await runVisualQualityMonitor({
      packets: shots,
      reviewClient: { review: async () => ({ narrativeScore: 1, visualScore: 1, costLog }) },
    });
    assert.equal(quality.status, "failed");
    assert.equal(quality.paidProviderCalls, 1);
    assert.deepEqual(quality.findings, [{ code: "cost_unreported", shotId: "one" }]);
  }
});

async function liveRun({ imageCost, reviewCost }) {
  let renders = 0;
  const { payload } = await runVideoRemixAsync({
    referenceUrl: "https://example.com/reference", brief: "Priced live scene", mode: "live", budgetUsd: 10, shotCount: 1,
    approvals: ["paid-model-call", "render-action", "cloud-deploy", "payment-action"],
    sourceCards: ["a", "b", "c"].map((id) => ({ sourceId: id, url: `https://${id}.example` })),
    workflow: { imageConsistencyPolicy: { candidateCount: 2, required: true } },
  }, {
    clients: {
      live: true,
      imageGenerationClient: { generate: async () => ({ assetUrl: "https://assets.example/a.png", costLog: imageCost }) },
      visualReviewClient: {
        reviewCandidate: async () => ({ consistencyScore: 1, costLog: PRICED }),
        review: async () => ({ narrativeScore: 1, visualScore: 1, costLog: reviewCost }),
      },
      renderClient: {
        isDeterministicMock: false, requiresAsyncHarness: true, provider: "test-video",
        dispatch: async () => { renders += 1; return { assetUrl: "https://assets.example/video.mp4", provider: "test-video", costCents: 0 }; },
      },
      commerceClient: null,
    },
    mediaPersister: { persist: async ({ stageId, shotId }) => ({ durableR2Url: `https://assets.example/${stageId}/${shotId}`, objectKey: `${stageId}/${shotId}` }) },
  });
  return { payload, renders };
}

test("a live run without a price stops before render, publish and checkout, and names the stage", async () => {
  const priced = await liveRun({ imageCost: PRICED, reviewCost: PRICED });
  assert.equal(priced.renders, 1);
  assert.equal(priced.payload.state, "complete");
  assert.deepEqual(priced.payload.budgetMeters.unreportedCostStages, []);
  assert.equal(priced.payload.budgetMeters.actualCostUsd, 0.1);

  for (const [costs, stage, renders] of [
    [{ imageCost: UNPRICED, reviewCost: PRICED }, "image_consistency", 0],
    [{ imageCost: PRICED, reviewCost: UNPRICED }, "visual_review", 1],
  ]) {
    const held = await liveRun(costs);
    assert.equal(held.renders, renders);
    assert.equal(held.payload.state, "blocked");
    assert.deepEqual(held.payload.budgetMeters.unreportedCostStages, [stage]);
    assert.equal(held.payload.costLogs.find((entry) => entry.stageId === stage).actualCostUsd, null);
    assert.equal(held.payload.failureHandling.failures.at(-1).reason, "cost_unreported");
    assert.equal(held.payload.commerce.checkout.sessionId, "");
    assert.deepEqual(held.payload.commerce.publish.publishedUrls, []);
  }
});
