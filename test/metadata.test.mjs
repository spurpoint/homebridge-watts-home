import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
const pkg = read('package.json');
const schema = read('config.schema.json');

test('package.json declares how accessories are published', () => {
  assert.ok(pkg.keywords.includes('homebridge-plugin'));
  assert.ok(pkg.keywords.includes('supports-hap'));
  assert.ok(!pkg.keywords.includes('supports-matter'), 'this plugin does not register Matter accessories');
});

test('settings schema follows the rules the verification check enforces', () => {
  const { properties, required } = schema.schema;
  assert.ok(properties.name, 'has a name property');
  assert.deepEqual(required, ['email', 'password']);
  for (const [key, field] of Object.entries(properties)) {
    assert.notEqual(typeof field.required, 'boolean', `${key} must not set "required" as a boolean`);
  }
  for (const field of required) {
    assert.ok(properties[field], `required field ${field} exists`);
  }
});

test('the settings form only lists fields that exist', () => {
  for (const key of schema.layout) {
    assert.ok(schema.schema.properties[key], key);
  }
});
