import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/';
const cache = new URL('../node_modules/.cache/twiggy-minilm/', import.meta.url);
const manifest = {
  'config.json': '7135149F7CFFA1A573466C6E4D8423ED73B62FD2332C575BF738A0D033F70DF7',
  'tokenizer.json': 'DA0E79933B9ED51798A3AE27893D3C5FA4A201126CEF75586296DF9B4D2C62A0',
  'tokenizer_config.json': '9261E7D79B44C8195C1CADA2B453E55B00AEB81E907A6664974B4D7776172AB3',
  'onnx/model_quantized.onnx': 'AFDB6F1A0E45B715D0BB9B11772F032C399BABD23BFC31FED1C170AFC848BDB1',
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
await mkdir(new URL('onnx/', cache), { recursive: true });
for (const [name, hash] of Object.entries(manifest)) {
  const path = new URL(name, cache);
  const cached = await readFile(path).catch(() => null);
  if (!cached || digest(cached) !== hash) {
    const res = await fetch(base + name, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw Error('Download failed for ' + name + ' HTTP ' + res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (digest(bytes) !== hash) throw Error('Unexpected file content for ' + name);
    await writeFile(path, bytes);
  }
  console.log('Verified', name);
}
