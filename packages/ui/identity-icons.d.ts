import type { ReactNode } from 'react';
interface IconProps { size?: number; className?: string; monochrome?: boolean }
export function TechnologyIcon(props: IconProps & { name?: string | null }): ReactNode;
export function ProviderIcon(props: IconProps & { provider?: string | null; modelId?: string | null }): ReactNode;
export function FileFormatIcon(props: IconProps & { format?: string; filename?: string }): ReactNode;
export function LinkDestinationIcon(props: IconProps & { href?: string | null }): ReactNode;
