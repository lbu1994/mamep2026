import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import Tooltip from "antd/es/tooltip";

/** 单行省略所需样式；测量 scrollWidth/clientWidth 需要元素本身为块级并限制宽度。 */
const ELLIPSIS_STYLE: CSSProperties = {
  display: "block",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

export interface TruncatedTextProps {
  text: string;
  children?: ReactNode;
  className?: string;
  /**
   * 可聚焦模式（如侧栏分组标题）：键盘焦点也可触发提示，并通过 aria-label
   * 暴露完整名称。非可聚焦模式（表头、下拉项）不加入 Tab 序列。
   */
  focusable?: boolean;
}

/**
 * 文字省略提示：仅当文字被省略号截断（scrollWidth > clientWidth）时，悬停或聚焦
 * 才提示完整文字；未截断时不弹出，避免复述可见文字。
 *
 * 截断状态在挂载后与尺寸变化时预先测量，而不是在 focus/pointerenter 事件里测量：
 * antd 的焦点触发提示只在打开那一刻读取 title，事件内才设置的 title 不会弹出。
 */
export function TruncatedText({
  text,
  children,
  className,
  focusable = false,
}: TruncatedTextProps): ReactNode {
  const elementRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (element === null) return;
    const measure = (): void => {
      setTruncated(element.scrollWidth > element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);

  return (
    <Tooltip
      title={truncated ? text : undefined}
      trigger={focusable ? ["hover", "focus"] : ["hover"]}
    >
      <span
        ref={elementRef}
        className={className}
        style={ELLIPSIS_STYLE}
        tabIndex={focusable ? 0 : undefined}
        aria-label={focusable ? text : undefined}
      >
        {children ?? text}
      </span>
    </Tooltip>
  );
}
