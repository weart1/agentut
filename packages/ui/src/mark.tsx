/** The sign of Agentut: A and T share one leg. The box is 100 by 100. BOLD is for small tiles: icons of apps, the tab of a browser. */
export const SIGN = 'M4 88L42 12H96V24H72V88H60V65H29.5L18 88ZM35.5 53H60V24H50Z';
export const SIGN_BOLD = 'M2 90L41 12H98V28H76V90H60V70H30L20 90ZM38 54H60V28H51Z';

export const Mark = ({ size = 28, className }: { size?: number; className?: string }) => <svg aria-hidden width={size} height={size} viewBox="0 0 100 100" className={className}><path d={SIGN} fill="currentColor" fillRule="evenodd" /></svg>;
