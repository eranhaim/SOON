/** Hebrew counts read badly as "1 ביקורות"; use the singular phrase for one. */
export const reviewsText = (n: number) => (n === 1 ? 'ביקורת אחת' : `${n} ביקורות`);
export const vendorsText = (n: number) => (n === 1 ? 'ספק אחד' : `${n} ספקים`);
