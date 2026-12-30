// Catégories de Yaltris Marché (même liste que la contrainte SQL products_category_chk)
export const CATEGORIES = [
  { id: 'mode', label: 'Mode et vêtements', emoji: '👗' },
  { id: 'beaute', label: 'Beauté et soins', emoji: '💄' },
  { id: 'accessoires', label: 'Accessoires et bijoux', emoji: '👜' },
  { id: 'alimentation', label: 'Alimentation', emoji: '🍲' },
  { id: 'maison', label: 'Maison et déco', emoji: '🏠' },
  { id: 'electronique', label: 'Électronique', emoji: '🔊' },
  { id: 'enfants', label: 'Bébé et enfants', emoji: '🧸' },
  { id: 'prestations', label: 'Prestations', emoji: '✂️' },
  { id: 'autres', label: 'Autres', emoji: '🛍️' },
];
export const catLabel = (id) => (CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1]).label;
