// The browser tests' file bucket (decision 0058): the same S3-compatible test
// server the API suite uses, on a fixed port, so the e2e API sends every file
// straight from the browser exactly as production does. Test credentials only.
import { startS3Mock } from '../test/support/s3-mock.ts';

const port = Number(process.env.E2E_S3_PORT ?? '4900');
const mock = await startS3Mock({
  port,
  bucket: process.env.E2E_S3_BUCKET ?? 'entrisa-e2e',
  accessKeyId: 'E2EACCESSKEY',
  secretAccessKey: 'e2e-secret-not-real',
  region: 'us-west-2',
});
console.log(`e2e file bucket on ${mock.endpoint}`);
const stop = () => {
  void mock.close().then(() => process.exit(0));
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
