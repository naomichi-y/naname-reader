import { PricingClient, GetProductsCommand } from '@aws-sdk/client-pricing';
import { LLM_MODELS, anthropicCost, isBedrockModelId, isOpenAiModelId } from './settings.js';

const env = (name, fallback) => (process.env[name] ?? '').trim() || fallback;
const REGION = env('AWS_REGION', 'ap-northeast-1');
const BEDROCK_REGION = env('BEDROCK_REGION', REGION);
// The price list API exists only in some regions
const PRICING_ENDPOINT_REGION = 'us-east-1';
export const PRICE_REFRESH_MS = 24 * 60 * 60 * 1000;

export const prices = {
  // Unit price used to estimate the cost of past records of the removed Amazon Translate
  amazonPerMillionChars: 15,
  amazonDetectPerUnit: 0.0001,
  // Google and DeepL are not in the AWS price list, so their published pay-as-you-go unit prices are hard-coded
  googlePerMillionChars: 20,
  deeplPerMillionChars: 25,
  llm: {},
  fetchedAt: null,
};

export function llmPrice(modelId) {
  const id = String(modelId ?? '');
  if (prices.llm[id]) return prices.llm[id];
  const model = LLM_MODELS.find((m) => m.id === id);
  if (model) return model.cost;
  const claude = id.indexOf('claude-');
  if (claude >= 0) return anthropicCost(id.slice(claude)) ?? DEFAULT_PRICE;
  return isBedrockModelId(id) || isOpenAiModelId(id) ? null : DEFAULT_PRICE;
}
const DEFAULT_PRICE = { input: 2, output: 10 };

export const tokenCost = (row, price) => (price ? (row.input_tokens / 1e6) * price.input + (row.output_tokens / 1e6) * price.output : null);

let client;
async function fetchProducts(serviceCode, filters) {
  client ??= new PricingClient({ region: PRICING_ENDPOINT_REGION });
  const products = [];
  let token;
  do {
    const page = await client.send(
      new GetProductsCommand({
        ServiceCode: serviceCode,
        Filters: Object.entries(filters).map(([Field, Value]) => ({ Type: 'TERM_MATCH', Field, Value })),
        NextToken: token,
      }),
    );
    for (const item of page.PriceList ?? []) products.push(JSON.parse(String(item)));
    token = page.NextToken;
  } while (token);
  return products;
}

function unitPrice(products, pattern) {
  const product = products.find((p) => pattern.test(p.product?.attributes?.usagetype ?? ''));
  const dimensions = Object.values(product?.terms?.OnDemand ?? {}).flatMap((term) => Object.values(term.priceDimensions ?? {}));
  const first = dimensions.find((d) => Number(d.beginRange) === 0) ?? dimensions[0];
  const value = Number.parseFloat(first?.pricePerUnit?.USD ?? '');
  return Number.isFinite(value) && value > 0 ? value : null;
}

export async function refreshPrices(getProducts = fetchProducts) {
  const attempt = async (name, run) => {
    try {
      return await run();
    } catch (err) {
      console.error(`price lookup failed (${name}):`, err.name, err.message);
      return false;
    }
  };
  const results = await Promise.all([
    ...LLM_MODELS.filter((model) => model.priceName).map((model) =>
      attempt(model.id, async () => {
        const products = await getProducts('AmazonBedrockFoundationModels', {
          model: model.priceName,
          regionCode: BEDROCK_REGION,
          feature: 'On-demand Inference',
        });
        // A model ID starting with "global." is an inference profile that is not tied to a processing region. It is a separate row in the price list too
        const scope = model.id.startsWith('global.') ? 'global_' : '';
        const input = unitPrice(products, new RegExp(`_input_tokens_${scope}standard-Units$`));
        const output = unitPrice(products, new RegExp(`_output_tokens_${scope}standard-Units$`));
        // Updating only one of them would make them inconsistent, so replace them only when both were obtained
        if (input && output) prices.llm[model.id] = { input, output };
        return Boolean(input && output);
      }),
    ),
  ]);
  if (results.some(Boolean)) prices.fetchedAt = Date.now();
  return results.every(Boolean);
}
