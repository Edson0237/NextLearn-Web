/**
 * Ajustement des pages Word à la largeur disponible.
 *
 * `docx-preview` reproduit la géométrie réelle du document : chaque page est
 * une `<section>` dont la largeur, les marges et les polices sont exprimées en
 * points (une page A4 mesure 595 pt, soit environ 794 px). Rien, dans la
 * bibliothèque, ne ramène cette page à la taille de l'écran. Sur un téléphone
 * de 360 px, on lisait donc la page à l'échelle 1:1, environ 2,3 fois plus
 * grande que le même sujet en PDF, et coupée sur les côtés.
 *
 * Le lecteur PDF (`ng2-pdf-viewer`, `[original-size]="false"`) calcule, lui,
 * une échelle « largeur disponible / largeur de la page ». On applique ici la
 * même règle, page par page, avec la propriété CSS `zoom` : contrairement à
 * `transform: scale()`, elle réduit aussi la boîte de mise en page, donc la
 * hauteur de défilement, la sélection de texte et l'`IntersectionObserver`
 * des pages restent justes sans calcul supplémentaire.
 *
 * On ne réécrit pas la largeur des pages (`width: 100%`) : cela redistribue le
 * texte et casse tableaux, colonnes et tabulations du sujet.
 */

/**
 * Échelle maximale : jamais au-delà de la taille réelle de la page. Sur un
 * grand écran, une page Word agrandie à 1 400 px n'est pas plus lisible.
 */
export const ECHELLE_MAXIMALE = 1;

/**
 * Calcule l'échelle qui fait tenir une page dans la largeur disponible.
 *
 * Arrondie au millième **inférieur** : un arrondi au plus proche peut laisser
 * la page dépasser d'un pixel, et faire apparaître une barre de défilement
 * horizontale pour rien.
 */
export function calculerEchelle(largeurDisponible: number, largeurPage: number): number {
  if (!(largeurPage > 0) || !(largeurDisponible > 0)) return ECHELLE_MAXIMALE;
  const echelle = Math.floor((largeurDisponible / largeurPage) * 1000) / 1000;
  return Math.min(ECHELLE_MAXIMALE, echelle);
}

/**
 * Largeur réellement disponible pour une page : la boîte de contenu de
 * l'enveloppe, marges intérieures déduites.
 */
export function largeurDisponible(enveloppe: HTMLElement): number {
  const style = getComputedStyle(enveloppe);
  const marges = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return enveloppe.clientWidth - marges;
}

/**
 * Ajuste chaque page à la largeur de l'enveloppe et renvoie les échelles
 * appliquées, dans l'ordre des pages.
 *
 * Chaque page a sa propre échelle : un document peut mêler sections portrait
 * et paysage. Les largeurs sont mesurées à l'échelle 1, l'ancien `zoom` retiré
 * d'abord, pour que le calcul ne dépende pas du précédent.
 */
export function ajusterPagesALaLargeur(enveloppe: HTMLElement, pages: readonly HTMLElement[]): number[] {
  for (const page of pages) page.style.removeProperty('zoom');

  const disponible = largeurDisponible(enveloppe);
  // Toutes les lectures avant toute écriture : une seule mise en page.
  const largeurs = pages.map((page) => page.offsetWidth);
  const echelles = largeurs.map((largeur) => calculerEchelle(disponible, largeur));

  pages.forEach((page, i) => {
    const echelle = echelles[i] ?? ECHELLE_MAXIMALE;
    if (echelle < ECHELLE_MAXIMALE) page.style.setProperty('zoom', String(echelle));
  });
  return echelles;
}
