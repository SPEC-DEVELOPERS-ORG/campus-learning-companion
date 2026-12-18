export function StatusBanner({ variant = 'info', title, message, children }) {
  return (
    <div className={`banner banner-${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      {title ? <p className="banner-title">{title}</p> : null}
      {message ? <p className="banner-message">{message}</p> : null}
      {children}
    </div>
  );
}
