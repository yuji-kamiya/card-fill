// Settings shared by the build (test variant) and the browser tests.

/** Port of the local mock of the Anthropic and OpenAI APIs (test/browser/mock-api.mjs). Test files run in parallel, so only one may use it. */
export const MOCK_API_PORT = 47321;
const MOCK_API_BASE_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
/** Base URL per provider, as each SDK expects it (the OpenAI SDK's includes /v1). */
export const MOCK_API_BASE_URLS = { anthropic: MOCK_API_BASE_URL, openai: `${MOCK_API_BASE_URL}/v1` };

/** Sites the test build may enter; everything else is treated as "no access". */
export const TEST_HOST_PERMISSIONS = [
  "https://shop.example.com/*",
  "https://pay.example.net/*",
  "http://plain.example.com/*",
];
