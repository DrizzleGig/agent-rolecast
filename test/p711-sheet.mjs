import { sample } from './study-helpers.mjs';
import { studyFormatV5, studyFormatV6, studyFormatV7, studyBuild } from '../panel/study.mjs';
import { schedule, material, exerciseKey } from '../panel/lessons.mjs';
export function sheet(
  host = 'codex',
  course = 'notice',
  first = 'panel',
  bank = 6,
  format = studyFormatV5,
) {
  const data = sample(host, course, 'script', 0, first, { bank, baseline: 'blank', rotation: 0 });
  Object.assign(data, {
    format,
    session: '711abced',
    build: format === studyFormatV7 ? studyBuild : format === studyFormatV6 ? '0.7.12' : '0.7.11',
  });
  let time = data.setup.events.at(-1)[0];
  data.rounds = schedule(data).map((desc) => {
    const m = material(host, desc),
      panel = desc.method === 'panel',
      codes = ['open', 'ready'];
    for (const [i, step] of m.steps.entries()) {
      const send = (retry) => {
        if (panel) {
          if (i === 2 && m.initial.draft.tasks[2].receiveFrom.length === 0)
            codes.push('pick4', 'handoff', 'beforeEdit4', 'preview', 'save', 'restored4');
          codes.push('review' + (1 << i));
          if (retry) codes.push('confirmClick', 'localRetry');
          codes.push('confirmClick', 'confirmRequest', 'approve' + (1 << i), 'startRequest');
        }
        codes.push('send');
        if (panel)
          codes.push(
            ...(i === 2 ? ['received2'] : []),
            'inspect',
            [step.incomplete, step.again][retry] ? 'disabledAccept' : 'enabledAccept',
          );
      };
      send(0);
      for (let attempt = 1; attempt <= (step.again ? 2 : step.incomplete ? 1 : 0); attempt++) {
        if (panel)
          codes.push('listMaterials', 'previewGap', 'cancelMaterials', 'chooseMaterials', 'previewGap');
        codes.push('return');
        send(attempt);
      }
      codes.push('accept');
    }
    codes.push('finish');
    const warm = desc.topic === 'warm';
    return {
      item: exerciseKey(host, desc),
      exposure: warm ? 'unknown' : 'new',
      ...(warm ? {} : { familiarity: 'first' }),
      events: codes.map((c) => [
        (time += 100),
        c,
        /^(send|approve|review|accept|return|save|preview$)/.test(c) && panel ? 10 : 0,
      ]),
    };
  });
  return data;
}
