import type { Permission } from '@atendo/shared';

/**
 * Quem está pedindo. `permissions` vem do JwtAuthGuard; o papel fica só para o dono do
 * sistema, que dá suporte entrando como o cliente e não tem perfil neste tenant.
 */
export type Viewer = { id: string; role: string; permissions?: readonly Permission[]; numberIds?: readonly string[]; departmentIds?: readonly string[] };

/** Tem a permissão? O dono do sistema (super_admin) pode tudo. */
export const may = (v: Viewer, p: Permission) => v.role === 'super_admin' || !!v.permissions?.includes(p);
