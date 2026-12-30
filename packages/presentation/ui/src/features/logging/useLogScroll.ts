import { useLayoutEffect, useRef, useState } from "react";
import type { ListyRef } from "antd/es/listy";
import { isNearBottom } from "./log-scroll";
import { useAppStore } from "../../state/app-store";
import type { usePanelLayout } from "./usePanelLayout";

export function useLogScroll(panelLayoutModel: ReturnType<typeof usePanelLayout>) {
  const { collapsed, activeTab, commLog } = panelLayoutModel;
  const autoScroll = useAppStore((s) => s.commLogAutoScroll);
  const setAutoScroll = useAppStore((s) => s.setCommLogAutoScroll);
  const stickToBottom = useRef(autoScroll);
  const listyRef = useRef<ListyRef | null>(null);
  // Listy 的 height 是数字 prop，必须跟随面板内容区实际高度（面板高度可拖拽调节）。
  const [commLogArea, setCommLogArea] = useState<HTMLDivElement | null>(null);
  // 非零默认避免首次渲染退化为全量渲染；后续由渲染驱动测量修正。
  const [commListHeight, setCommListHeight] = useState(120);

  useLayoutEffect(() => {
    const area = commLogArea;
    if (!area || collapsed || activeTab !== "commlog") return;
    const measure = () => setCommListHeight(area.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [commLogArea, activeTab, collapsed]);

  // Align before the browser delivers scroll events for the previous update.
  // Deferring to rAF lets those events compare an old offset with the new height
  // and pause following. Depend on the entries even when retention keeps the count fixed.
  useLayoutEffect(() => {
    if (!autoScroll || !stickToBottom.current || collapsed || activeTab !== "commlog") return;
    const lastSeq = commLog[commLog.length - 1]?.seq;
    if (lastSeq === undefined) return;
    listyRef.current?.scrollTo({ key: lastSeq, align: "bottom" });
  }, [commLog, autoScroll, activeTab, collapsed, commListHeight]);

  const handleCommScroll = (e: React.UIEvent<HTMLElement>): void => {
    const el = e.currentTarget;
    stickToBottom.current = isNearBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
  };

  const changeAutoScroll = (checked: boolean) => {
    stickToBottom.current = checked;
    setAutoScroll(checked);
  };
  return {
    autoScroll,
    changeAutoScroll,
    setCommLogArea,
    listyRef,
    commListHeight,
    handleCommScroll,
  };
}
