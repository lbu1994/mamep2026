/** 工作区导入替换及滚动窗口扩充期间的轻量单元格占位。 */
export function DeferredCellPlaceholder({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}): React.ReactNode {
  return (
    <span
      className={`register-table__virtual-placeholder${
        className === undefined ? "" : ` ${className}`
      }`}
      aria-hidden
    >
      {children}
    </span>
  );
}
