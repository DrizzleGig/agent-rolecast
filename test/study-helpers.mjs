import { schedule, material, exerciseKey } from '../panel/lessons.mjs';
import { studyFormat, studyFormatV2 } from '../panel/study.mjs';
export function sample(
  host = 'codex',
  course = 'all',
  source = 'script',
  variant = 0,
  first = 'manual',
  design,
) {
  let counter = 0;
  const data = { format: studyFormat, host, course, source, variant, first, experience: 'first' };
  if (design) Object.assign(data, design, { format: studyFormatV2 });
  function record(item, codes, exposure = 'new') {
    return {
      item,
      exposure,
      events: ['open', ...codes, 'finish'].map((code) => [(counter += 100), code, 0]),
    };
  }
  data.setup = record(host + '/setup', ['probeError', 'probe', 'probe', 'probe'], 'unknown');
  data.rounds = schedule(data).map((r) => {
    const panel = r.method === 'panel';
    const steps = material(host, r).steps;
    const codes = ['ready'];
    if (r.fault) {
      if (r.fault !== 'clean') codes.push('review3', 'blind', 'edit', 'identify', 'preview', 'save');
      codes.push('review3', 'approve3');
    } else {
      const mask = (1 << steps.length) - 1;
      const submit = (lost) =>
        codes.push(lost ? 'lost' : 'send', ...(lost ? ['reconcile'] : []), ...(panel ? ['inspect'] : []));
      if (panel && r.topic === 'evidence') codes.push('handoff', 'preview', 'save');
      if (panel) codes.push('review' + mask, 'approve' + mask);
      for (const s of steps) {
        submit(s.lost);
        if (s.incomplete) {
          codes.push('return');
          if (panel) codes.push('review6', 'approve6');
          submit(false);
        }
        codes.push('accept');
      }
    }
    return record(exerciseKey(host, r), codes, design && r.topic === 'warm' ? 'unknown' : 'new');
  });
  return data;
}
