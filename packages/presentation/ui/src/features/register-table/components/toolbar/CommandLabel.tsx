export function CommandLabel({ text, detail }: { text: string; detail: string }) {
  return (
    <span className="register-command-label">
      <span>{text}</span>
      <span className="register-command-detail">{detail}</span>
    </span>
  );
}
