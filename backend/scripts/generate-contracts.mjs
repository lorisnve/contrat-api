import { readFile, mkdir, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';
import { parse } from 'yaml';
import sampler from 'openapi-sampler';

const root = new URL('../', import.meta.url);
await mkdir(new URL('generated/', root), { recursive: true });
for (const name of ['classement-v1', 'seance-05', 'session.openapi']) {
  const source = new URL(`contracts/${name === 'seance-05' ? 'seance-05.openapi' : name}.yaml`, root);
  const text = await readFile(source, 'utf8');
  const spec = parse(text);
  const types = astToString(await openapiTS(source));
  await writeFile(new URL(`generated/${name}.d.ts`, root), types);
  const mocks = {};
  const resolve = value => value?.$ref
    ? value.$ref.slice(2).split('/').reduce((node, key) => node[key], spec) : value;
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      if (!operation.operationId) continue;
      const [status, definition] = Object.entries(operation.responses).find(([s]) => /^2\d\d$/.test(s));
      const response = resolve(definition);
      const schema = response.content?.['application/json']?.schema;
      mocks[operation.operationId] = { method: method.toUpperCase(), path: spec.servers[0].url + path,
        status: Number(status), body: schema ? sampler.sample(schema, {}, spec) : null };
    }
  }
  await writeFile(new URL(`generated/${name}.mocks.json`, root), JSON.stringify(mocks, null, 2) + '\n');
}
