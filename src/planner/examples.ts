export function example() {
  return {
    goal: '给插件增加中断恢复，补测试，更新 README 和公告，准备发布',
    main: '6.3 Astra / Max（示例）',
    maxParallel: 2,
    preference: 'balanced',
    policy: { control: 'dispatch' },
    tasks: [
      {
        id: 'T1',
        title: '判断恢复时如何避免重复写入',
        kind: 'design',
        judgment: 'open',
        impact: 'high',
        deliverable: '状态规则与失败样例',
        acceptance: '重复恢复只写入一次',
      },
      {
        id: 'T2',
        title: '实现已定规则并补测',
        kind: 'build',
        judgment: 'bounded',
        tools: ['read', 'patch', 'test'],
        writes: ['src/recovery.ts', 'test/recovery.test.ts'],
        dependsOn: ['T1'],
        deliverable: '补丁、测试与对外可用事实',
      },
      {
        id: 'T3',
        title: '根据已验证命令更新 README',
        kind: 'document',
        judgment: 'fixed',
        materials: ['T2 已验收的变更摘要'],
        writes: ['README.md'],
        dependsOn: ['T2'],
      },
      {
        id: 'T4',
        title: '把更新说明改写成社区公告',
        kind: 'outreach',
        judgment: 'fixed',
        materials: ['T2 已验收的变更摘要'],
        dependsOn: ['T2'],
      },
      {
        id: 'T5',
        title: '核包并准备发布',
        kind: 'verify',
        method: 'script',
        checklist: '已审核的本地核包清单',
        tools: ['verify'],
        dependsOn: ['T2', 'T3'],
        acceptance: '核对版本、文件清单与摘要，等待人工发布',
      },
    ],
  };
}
export function eventExample() {
  return {
    goal: '准备读书会通知与报名说明',
    tasks: [
      {
        id: 'A',
        title: '核实读书会名额，海报和报名表不一致',
        kind: 'outreach',
        conflicts: ['海报写 30 人，表单写 20 人，请负责人指定权威来源'],
      },
      { id: 'B', title: '根据已确认的地点和时间撰写交通提示', kind: 'outreach', judgment: 'fixed' },
      { id: 'C', title: '整理报名说明', kind: 'document', dependsOn: ['A', 'B'] },
    ],
  };
}
