import { APICallError, generateText, tool } from 'ai';
import { z } from 'zod';
import { genieModel, MODEL_ID } from '../server/gemini';

async function check() {
  // No execute handlers: this checks model selection without touching a real cart.
  const result = await generateText({
    model: genieModel(),
    prompt: 'What is currently in my cart? Use the appropriate tool to check.',
    tools: {
      search_restaurants: tool({
        description: 'Find restaurants for a new order.',
        inputSchema: z.strictObject({ query: z.string() }),
      }),
      view_cart: tool({
        description: 'Read the current cart and total.',
        inputSchema: z.strictObject({}),
      }),
    },
    maxRetries: 0,
    maxOutputTokens: 512,
    abortSignal: AbortSignal.timeout(30000),
  });
  const [call] = result.toolCalls;
  if (result.toolCalls.length !== 1 || call?.toolName !== 'view_cart' ||
      !z.strictObject({}).safeParse(call.input).success) {
    throw new Error('Unexpected tool selection');
  }
  console.log('PASS', MODEL_ID, 'selected view_cart with empty arguments');
  console.log('Tokens used:', result.totalUsage.totalTokens ?? 'unreported');
}

check().catch(error => {
  // Raw provider exceptions can include request details.
  const status = APICallError.isInstance(error) ? error.statusCode : undefined;
  console.error('Gemini check failed:', status ? 'HTTP ' + status :
    error instanceof Error && ['GEMINI_API_KEY is missing', 'Unsupported GEMINI_MODEL',
      'Unexpected tool selection'].includes(error.message) ? error.message : 'request failed');
  process.exitCode = 1;
});
