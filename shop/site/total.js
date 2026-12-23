export const MUG = 12.8;
export const SHIPPING = 0;

export const items = () => Number(sessionStorage.getItem('mugs') ?? '2');
export const total = () => (items() * MUG + SHIPPING).toFixed(2);
