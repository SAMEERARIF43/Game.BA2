import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useCareer } from '../src/hooks/useCareer.ts';
import { DEFAULT_SETTINGS } from '../src/settings/settingsStorage.ts';

test('Career requests identity and leaderboard once per open or manual refresh on 503', async t => {
  // The probe renders no elements. React only needs a root and event targets to run effects.
  const ownerDocument = Object.assign(new EventTarget(), { nodeType: 9 });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'DIV', ownerDocument, namespaceURI: 'http://www.w3.org/1999/xhtml',
  });
  Object.assign(globalThis, {
    window: { document: ownerDocument, HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  });

  // Resolve requests individually so a regression fails on the next POST instead of looping.
  const calls: string[] = [];
  const pending: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    return new Promise<Response>(resolve => pending.push(resolve));
  });
  const respond503 = () => act(async () => {
    const resolve = pending.shift();
    assert.ok(resolve, 'expected a pending stats request');
    resolve(new Response(null, { status: 503 }));
  });

  let career!: ReturnType<typeof useCareer>;
  function Probe({ open }: { open: boolean }) {
    career = useCareer(open, DEFAULT_SETTINGS);
    return null;
  }
  const show = (open: boolean) => act(async () => {
    root.render(createElement(Probe, { open }));
  });

  async function checkFallback() {
    assert.equal(career.loading, true);
    assert.deepEqual(calls, ['POST /api/players']);
    await respond503();
    await respond503();
    await show(true);
    assert.deepEqual(calls, ['POST /api/players', 'GET /api/leaderboard?limit=25']);
    assert.equal(career.loading, false);
    assert.equal(career.profile, null);
    assert.deepEqual(career.leaderboard, []);
    assert.match(career.notice ?? '', /Showing local progression fallback/);
    calls.length = 0;
  }

  await show(false);
  assert.deepEqual(calls, []);
  await show(true);
  await checkFallback();
  await act(async () => career.refresh());
  await checkFallback();
  await show(false);
  await show(true);
  await checkFallback();
});
