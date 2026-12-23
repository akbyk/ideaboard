'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVersion, compareVersions, pickUpdate } = require('../updates');

const rel = (tag_name, extra = {}) => ({ tag_name, draft: false, prerelease: tag_name.includes('-'), ...extra });

test('versions are ordered, betas before the real release', () => {
  const order = ['0.2.0', '0.3.0-alpha', '0.3.0-beta', '0.3.0-beta.1', '0.3.0-beta.2', '0.3.0-beta.10', '0.3.0', '0.10.0', '1.0.0'];
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) {
      assert.equal(Math.sign(compareVersions(parseVersion(order[i]), parseVersion(order[j]))), Math.sign(i - j), `${order[i]} and ${order[j]}`);
    }
  }
});

test('someone on a beta hears about newer betas and releases', () => {
  assert.equal(pickUpdate([rel('v0.3.0-beta.2'), rel('v0.3.0-beta.10')], '0.3.0-beta.1').version, '0.3.0-beta.10');
  assert.deepEqual(pickUpdate([rel('v0.3.0-beta.2'), rel('v0.3.0')], '0.3.0-beta.2'), { version: '0.3.0', tag: 'v0.3.0' });
});

test('someone on a normal release is not offered betas', () => {
  assert.equal(pickUpdate([rel('v0.4.0-beta.1')], '0.3.0'), null);
  assert.equal(pickUpdate([rel('v0.4.0', { prerelease: true })], '0.3.0'), null);
  assert.equal(pickUpdate([rel('v0.4.0-beta.1'), rel('v0.3.1')], '0.3.0').version, '0.3.1');
});

test('the same version, older ones, drafts and odd answers give nothing', () => {
  assert.equal(pickUpdate([rel('v0.3.0'), rel('v0.2.0')], '0.3.0'), null);
  assert.equal(pickUpdate([rel('v9.0.0', { draft: true })], '0.3.0'), null);
  for (const odd of [null, {}, 'x', [null], [{}], [rel('latest')], [rel('v1')], [rel('v1.0.0/../../evil')]]) {
    assert.equal(pickUpdate(odd, '0.3.0'), null);
  }
});
