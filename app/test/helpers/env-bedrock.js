// Use dummy AWS credentials so the SDK does not go looking for an instance role and the like
import './env.js';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('SUMMARY_') || name === 'BEDROCK_REGION') delete process.env[name];
}
process.env.AWS_REGION = 'ap-northeast-1';
delete process.env.AWS_BEARER_TOKEN_BEDROCK;
delete process.env.AWS_SESSION_TOKEN;
process.env.AWS_ACCESS_KEY_ID = 'AKIATESTTESTTESTTEST';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';
