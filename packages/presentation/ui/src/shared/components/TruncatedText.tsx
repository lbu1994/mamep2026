import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import Tooltip, { type TooltipProps } from "antd/es/tooltip";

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
  placement?: TooltipProps["placement"];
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
 * 等提示被触发后再测量，避免表头挂载时强制布局；交互期间继续跟踪尺寸变化。
 */
export function TruncatedText({
  text,
  children,
  className,
  placement = "top",
  focusable = false,
}: TruncatedTextProps): ReactNode {
  const elementRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!open || element === null) return;
    const closeIfTextFits = (): void => {
      if (element.scrollWidth <= element.clientWidth) setOpen(false);
    };
    closeIfTextFits();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(closeIfTextFits);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);

  return (
    <Tooltip
      title={text}
      placement={placement}
      open={open}
      onOpenChange={(next) => {
        const element = elementRef.current;
        setOpen(
          next && element !== null && element.scrollWidth > element.clientWidth,
        );
      }}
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
