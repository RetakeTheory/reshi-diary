import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverCoursebookCode} from '../lib/coursebook-mail.ts';

test('coursebook mail accepts only the private issuer and fixed templates', async () => {
  const env = {COURSEBOOK_MAIL_TOKEN: 'a'.repeat(64), RESEND_API_KEY: 'dummy', RESEND_FROM: 'Diary <info@mail.example.org>'};
  const message = {token: env.COURSEBOOK_MAIL_TOKEN, email: 'alice@example.org', code: '01234567', purpose: 'register'};
  const sent = [];
  const deliver = data => deliverCoursebookCode(env, data, async (url, args) => {
    assert.equal(url, 'https://api.resend.com/emails');
    sent.push(JSON.parse(args.body));
    return new Response('{}');
  });
  for (const bad of [{token: 'b'.repeat(64)}, {purpose: 'login'}, {code: '<script>'}, {email: 'bad@example.org,ok@example.org'}]) {
    assert.equal(await deliver({...message, ...bad}), false);
  }
  assert.equal(sent.length, 0);
  assert.ok(await deliver(message));
  assert.ok(await deliver({...message, purpose: 'reset'}));
  assert.equal(sent[0].from, '红课题本 <info@mail.example.org>');
  assert.deepEqual(sent[0].to, [message.email]);
  assert.match(sent[0].text, /01234567/);
  assert.doesNotMatch(sent[0].subject, /01234567/);
  assert.match(sent[1].subject, /重设密码/);
});
