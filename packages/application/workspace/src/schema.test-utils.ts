import { type RtuConnectionProfile, type Workspace } from "@mamep2026/domain";

export function mutate(w: Workspace, patch: (mutable: Workspace) => void): Workspace {
  patch(w);
  return w;
}

/** 测试辅助：默认工作区首个 profile 为 RTU，收窄联合类型后返回。 */
export function firstRtuProfile(profiles: Workspace["connectionProfiles"]): RtuConnectionProfile {
  const profile = profiles[0];
  if (profile === undefined || profile.protocol !== "rtu") {
    throw new Error("expected first connection profile to be RTU");
  }
  return profile;
}
