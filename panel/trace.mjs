// Offline v5–v7. All fields are finite categories, ordinals, bit sets or relative milliseconds.
export const reasons = {
  Retry: '未同意新尝试',
  Budget: '预算暂停',
  Binding: '入口绑定变化',
  Stale: '页面或许可失效',
  Consent: '授权不足',
  Mismatch: '练习约定不符',
  IO: '接口异常，结果未确认',
  Unknown: '未知原因',
};
export function refusalCode(error) {
  const key = error?.code;
  if (!error) return 'IO';
  if (key === 'PLAN_STALE' && error.details?.reason === 'binding') return 'Binding';
  if (key === 'RETRY_CONSENT') return 'Retry';
  if (key === 'BUDGET') return 'Budget';
  if (['BINDING', 'BINDING_CHANGED', 'HOST_CHANGED'].includes(key)) return 'Binding';
  if (['EXPIRED', 'STATE_STALE', 'PLAN_STALE', 'ALREADY_ACTIVE'].includes(key)) return 'Stale';
  if (['CONSENT', 'CONTEXT_CONSENT'].includes(key)) return 'Consent';
  if (key === 'LAB_MISMATCH') return 'Mismatch';
  return 'Unknown';
}
const local = /^local(Retry|Consent)$/;
const rejected = /^(deny|noStart)(Retry|Budget|Binding|Stale|Consent|IO|Unknown)$/;
const edit = /^(beforeEdit|restored|conflict)([0-7])$/;
export const extraEvent = (key) =>
  /^received(?:[0-7]|Unknown)$/.test(key) ||
  local.test(key) ||
  rejected.test(key) ||
  edit.test(key) ||
  [
    'confirmRequest',
    'startRequest',
    'foundRun',
    'disabledAccept',
    'enabledAccept',
    'previewGap',
  ].includes(key);
export const waitEvent = (key) => rejected.test(key);
const assert = (condition) => {
  if (!condition) throw Error('评测操作缺段、重复或次序不符');
};
const ids = (mask) => [1, 2, 3].filter((i) => mask & (1 << (i - 1)));
export function trace(events, desc, steps, timed, v6 = false, v7 = false) {
  const panel = desc.method === 'panel';
  const confirmations = [],
    starts = [],
    edits = [],
    receipts = [];
  let time = 0,
    review = 0,
    task = 1,
    attempt = 1,
    click,
    start,
    change,
    receipt,
    expected,
    approved = 0;
  let returned = null,
    acceptedB = null,
    afterSave,
    preview = false;
  const now = () => (timed ? time : null),
    elapsed = (from) => (timed && from != null ? time - from : null);
  for (let i = 1; i < events.length; i++) {
    const [at, key, delay] = events[i],
      [prev, last] = events[i - 1];
    if (!['pause', 'background', 'timeout'].includes(last)) time += at - prev - delay;
    if (['pause', 'resume', 'timeout', 'background'].includes(key)) continue;
    if (expected && change?.saved) {
      if (key === 'io') continue;
      // score() only admits this sequence after a confirmed write.
      if (v7 && key === 'refreshFailed') {
        change.readPending = true;
        continue;
      }
      if (v7 && key === 'refreshed' && change.readPending) {
        change.readPending = false;
        continue;
      }
      if (v7 && key === 'stop' && change.readPending) {
        expected = null;
        continue;
      }
    }
    if (expected) {
      assert(expected.test(key));
      expected = null;
    }
    if (extraEvent(key)) assert(panel);
    if (/^review[1-7]$/.test(key)) {
      review = Number(key.at(-1));
      if (afterSave && review & 4) {
        afterSave.toReviewMs = elapsed(afterSave.savedMs);
        afterSave = null;
      }
    }
    if (/^recovered[1-7]$/.test(key)) {
      const previous = confirmations.at(-1);
      assert(
        panel &&
          previous?.reason === 'IO' &&
          previous.outcome === null &&
          review === +key.at(-1) &&
          previous.tasks.join() === ids(review).join(),
      );
      previous.outcome = 'recovered';
      previous.recoveredMs = now();
      approved |= review;
      review = 0;
    }
    if (key === 'confirmClick') {
      assert(!click && review);
      click = {
        tasks: ids(review),
        clickMs: now(),
        requested: false,
        outcome: null,
        reason: null,
        issuedMs: null,
        afterReturnMs: null,
      };
      confirmations.push(click);
      expected = /^(local(Retry|Consent)|confirmRequest)$/;
    } else if (key === 'confirmRequest') {
      assert(click && !click.requested);
      click.requested = true;
      expected = /^(approve[1-7]|deny[A-Za-z]+|blind|wrongHandoff)$/;
    } else if (local.test(key) || /^deny/.test(key) || ['blind', 'wrongHandoff'].includes(key)) {
      assert(click && click.requested === !local.test(key));
      const why = local.exec(key)?.[1] ?? rejected.exec(key)?.[2] ?? 'Mismatch';
      if (why === 'Retry') assert(attempt > 1 && click.tasks.includes(task));
      click.outcome = why === 'IO' ? null : click.requested ? 'refused' : 'local';
      click.reason = why;
      click = null;
    } else if (/^approve[1-7]$/.test(key)) {
      assert(click?.requested && Number(key.at(-1)) === review);
      click.outcome = 'issued';
      click.issuedMs = now();
      if (click.tasks.includes(task)) click.afterReturnMs = elapsed(returned);
      approved |= review;
      review = 0;
      click = null;
    }
    if (key === 'startRequest') {
      assert(!start && task <= steps.length && (approved & (1 << (task - 1))) !== 0);
      start = {
        task,
        attempt,
        requestMs: now(),
        submitted: null,
        reason: null,
        submitMs: null,
        afterReturnMs: null,
        afterBMs: null,
        received: null,
      };
      starts.push(start);
      expected = /^(send|lost|noStart[A-Za-z]+)$/;
    } else if (key.startsWith('noStart')) {
      assert(start);
      start.reason = rejected.exec(key)[2];
      start.submitted = start.reason === 'IO' ? null : false;
      start = null;
    } else if (key === 'foundRun') {
      const prior = starts.at(-1);
      assert(
        !start &&
          prior?.task === task &&
          prior.attempt === attempt &&
          prior.reason === 'IO' &&
          prior.submitted === null &&
          approved & (1 << (task - 1)),
      );
      start = prior;
      start.recovered = true;
      expected = /^(send|lost)$/;
    } else if (panel && (key === 'send' || key === 'lost')) {
      assert(start);
      start.submitted = true;
      start.submitMs = now();
      start.afterReturnMs = elapsed(returned);
      start.afterBMs = elapsed(acceptedB);
      if (task === 3) expected = /^received(?:[0-7]|Unknown)$/;
      approved &= ~(1 << (task - 1));
      start = null;
      review = 0;
    }
    if (key.startsWith('received')) {
      assert(task === 3 && last === 'send');
      starts.at(-1).received = key === 'receivedUnknown' ? null : ids(+key.at(-1));
    }
    if (key === 'send' || key === 'reconcile') {
      assert(!receipt);
      receipt = {
        task,
        attempt,
        missing: !![steps[task - 1].incomplete, steps[task - 1].again][attempt - 1],
        arrivedMs: now(),
        openedMs: panel ? null : now(),
        disabled: null,
        ...(v6
          ? {
              firstDecision: null,
              firstDecisionMs: null,
              wrongAccept: 0,
              wrongReturn: 0,
              wrongReason: 0,
              unexpectedButton: false,
            }
          : {}),
        firstChoice: null,
        firstChoiceMs: null,
        previews: 0,
        cancels: 0,
        blocked: 0,
        result: null,
        resultMs: null,
      };
      receipts.push(receipt);
    }
    if (key === 'inspect') {
      assert(receipt);
      receipt.openedMs ??= now();
      expected = /^(enabled|disabled)Accept$/;
      preview = false;
    }
    if (['disabledAccept', 'enabledAccept'].includes(key)) {
      assert(receipt && last === 'inspect');
      const disabled = key === 'disabledAccept';
      const unexpected = disabled !== (receipt.missing && !!steps[task - 1].task.delivery);
      if (v6) receipt.unexpectedButton ||= unexpected;
      else assert(!unexpected);
      receipt.disabled = disabled;
    }
    if (['listMaterials', 'chooseMaterials'].includes(key)) expected = /^previewGap$/;
    if (key === 'previewGap') {
      assert(receipt && ['listMaterials', 'chooseMaterials'].includes(last));
      receipt.previews++;
      preview = true;
    }
    if (key === 'cancelMaterials') {
      assert(receipt && preview);
      receipt.cancels++;
      preview = false;
    }
    if (
      [
        'listMaterials',
        'chooseMaterials',
        'wrongAccept',
        'wrongReturn',
        'wrongReason',
        'accept',
        'return',
      ].includes(key)
    ) {
      assert(receipt);
      if (!receipt.firstChoice) {
        receipt.firstChoice = key;
        receipt.firstChoiceMs = elapsed(receipt.arrivedMs);
      }
      if (v6 && !['listMaterials', 'chooseMaterials'].includes(key)) {
        if (!receipt.firstDecision) {
          receipt.firstDecision = key === 'accept' || key === 'wrongAccept' ? 'accept' : 'return';
          receipt.firstDecisionMs = elapsed(receipt.arrivedMs);
        }
        if (key.startsWith('wrong')) receipt[key]++;
        if (receipt.disabled && ['accept', 'wrongAccept'].includes(key)) receipt.unexpectedButton = true;
      }
      if (key.startsWith('wrong')) receipt.blocked++;
    }
    if (key === 'accept' || key === 'return') {
      receipt.result = key;
      receipt.resultMs = elapsed(receipt.arrivedMs);
      receipt = null;
      preview = false;
      if (key === 'return') {
        returned = time;
        attempt++;
        approved = 0;
        review = 0;
      } else {
        if (task === 2) acceptedB = time;
        task++;
        attempt = 1;
        returned = null;
      }
    }
    if (key === 'handoff') {
      review = 0;
      expected = /^beforeEdit[0-7]$/;
    }
    const pick = edit.exec(key);
    if (pick) {
      const bits = +pick[2];
      assert(bits < 1 << steps.length);
      if (pick[1] === 'beforeEdit') {
        assert(last === 'handoff');
        change = {
          before: ids(bits),
          after: null,
          savedMs: null,
          conflict: null,
          toReviewMs: null,
          reselected: 0,
        };
        edits.push(change);
      } else {
        assert(change && change.after === null && change.saved);
        change.after = ids(bits);
        change.conflict = pick[1] === 'conflict';
        assert(
          change.after.every((x) => change.before.includes(x)) &&
            (change.conflict || change.before.length === change.after.length),
        );
        change.selected = change.after.includes(3);
        afterSave = change;
        change = null;
      }
    }
    if (key === 'save') {
      approved &= desc.fault ? 0 : 3;
      if (!desc.fault) {
        assert(change);
        change.saved = true;
        change.savedMs = now();
        expected = /^(restored|conflict)[0-7]$/;
      }
    }
    if (afterSave && /^pick[0-7]$/.test(key)) {
      const next = +key.at(-1);
      if (next & 4 && !afterSave.selected) afterSave.reselected++;
      afterSave.selected = !!(next & 4);
    }
  }
  assert(!expected && !click && !start);
  return {
    confirmations,
    starts,
    edits,
    receipts,
    expanded: events.filter((e) => e[1] === 'expandQuick').length,
    switched: events.filter((e) => e[1] === 'switchFull').length,
  };
}
