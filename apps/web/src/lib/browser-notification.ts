/** Permissão de notificação do navegador (sem dependência de componente: usado pelo chat interno e pelos alertas). */
/** Pode pedir permissão de notificação? (só com clique da pessoa) */
export const canAskNotification = () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default';
export const askNotification = () => Notification.requestPermission().catch(() => 'denied' as const);
