import './helpers/env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prices, llmPrice, refreshPrices } from '../server/pricing.js';

const MODEL = 'global.anthropic.claude-sonnet-5-6';
const product = (usagetype, tiers) => ({
  product: { attributes: { usagetype } },
  terms: {
    OnDemand: {
      term: {
        priceDimensions: Object.fromEntries(tiers.map(([beginRange, USD], i) => [`d${i}`, { beginRange: String(beginRange), pricePerUnit: { USD: String(USD) } }])),
      },
    },
  },
});
const table = {
  AmazonBedrockFoundationModels: [
    product('APN1-MP:APN1_input_tokens_standard-Units', [[0, 9]]),
    product('APN1-MP:APN1_cache_read_tokens_global_standard-Units', [[0, 0.1]]),
    product('APN1-MP:APN1_input_tokens_global_standard-Units', [[10000000, 1], [0, 3]]),
    product('APN1-MP:APN1_output_tokens_global_standard-Units', [[0, 15]]),
  ],
};

test('default unit prices are used before fetching', () => {
  assert.deepEqual(llmPrice(MODEL), { input: 2, output: 10 });
  assert.equal(prices.fetchedAt, null);
  assert.deepEqual(
    [prices.googlePerMillionChars, prices.deeplPerMillionChars, prices.amazonPerMillionChars, prices.amazonDetectPerUnit],
    [20, 25, 15, 0.0001],
  );
  assert.deepEqual(llmPrice('unknown-model'), { input: 2, output: 10 }, 'a model not in the list gets the unit price of the first model');
});

test('unit prices are unchanged when no price list can be reached', async () => {
  const ok = await refreshPrices(async () => {
    throw new Error('AccessDenied');
  });
  assert.equal(ok, false);
  assert.deepEqual(llmPrice(MODEL), { input: 2, output: 10 });
  assert.equal(prices.fetchedAt, null);
});

test('only LLM model unit prices are taken from the price list; Amazon Translate prices are no longer fetched', async () => {
  const asked = [];
  const ok = await refreshPrices(async (service, filters) => {
    asked.push([service, filters]);
    return table[service];
  });
  assert.equal(ok, true);
  assert.deepEqual(asked.map(([service]) => service), ['AmazonBedrockFoundationModels'], 'models of the Anthropic API are not in the price list, so they are not looked up');
  assert.deepEqual([llmPrice('claude-opus-5-6'), llmPrice('claude-haiku-5-5')], [{ input: 4, output: 20 }, { input: 0.1, output: 0.5 }]);
  assert.deepEqual(llmPrice(MODEL), { input: 3, output: 15 }, 'a "global." model uses the unit price of the region-independent row, and the first tier when there are tiers');
  assert.equal(prices.amazonPerMillionChars, 15);
  assert.ok(prices.fetchedAt > 0);
  assert.deepEqual(asked.find(([service]) => service === 'AmazonBedrockFoundationModels')[1], {
    model: 'Claude Sonnet 5.6',
    regionCode: 'ap-northeast-1',
    feature: 'On-demand Inference',
  });
});

test('input and output prices are replaced only when both were found', async () => {
  const ok = await refreshPrices(async () => [product('APN1-MP:APN1_input_tokens_global_standard-Units', [[0, 99]])]);
  assert.equal(ok, false);
  assert.deepEqual(llmPrice(MODEL), { input: 3, output: 15 });
});
