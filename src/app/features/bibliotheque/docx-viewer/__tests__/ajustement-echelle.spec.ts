// @vitest-environment jsdom
import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ECHELLE_MAXIMALE,
  ajusterPagesALaLargeur,
  calculerEchelle,
} from '../ajustement-echelle';
import { DocxViewer } from '../docx-viewer';

/**
 * Non-régression du « zoom excessif » des documents Word.
 *
 * Les pages de docx-preview gardent la largeur physique du document (794 px
 * pour un A4) : sans mise à l'échelle, un téléphone de 360 px n'en montrait
 * qu'un fragment agrandi, bord gauche hors de portée. jsdom ne calcule aucune
 * mise en page : les largeurs sont simulées. Le rendu réel a été mesuré dans
 * Chromium (voir la fiche de correction).
 */

const LARGEUR_A4 = 794;

describe('calculerEchelle', () => {
  it('réduit une page A4 à la largeur d’un téléphone', () => {
    expect(calculerEchelle(360, LARGEUR_A4)).toBe(0.453);
  });

  it('arrondit vers le bas pour ne jamais dépasser d’un pixel', () => {
    const echelle = calculerEchelle(345, LARGEUR_A4);
    expect(echelle * LARGEUR_A4).toBeLessThanOrEqual(345);
  });

  it('n’agrandit jamais au-delà de la taille réelle sur grand écran', () => {
    expect(calculerEchelle(1366, LARGEUR_A4)).toBe(ECHELLE_MAXIMALE);
  });

  it('garde l’échelle 1 quand une largeur est inconnue (conteneur masqué, page non mesurée)', () => {
    expect(calculerEchelle(0, LARGEUR_A4)).toBe(1);
    expect(calculerEchelle(360, 0)).toBe(1);
    expect(calculerEchelle(Number.NaN, LARGEUR_A4)).toBe(1);
  });
});

/** Simule la largeur que jsdom ne calcule pas. */
function fixerLargeur(el: HTMLElement, propriete: 'clientWidth' | 'offsetWidth', valeur: () => number): void {
  Object.defineProperty(el, propriete, { configurable: true, get: valeur });
}

describe('ajusterPagesALaLargeur', () => {
  let enveloppe: HTMLDivElement;

  beforeEach(() => {
    enveloppe = document.createElement('div');
    enveloppe.style.padding = '0 8px';
    document.body.appendChild(enveloppe);
  });

  afterEach(() => enveloppe.remove());

  function page(largeur: number): HTMLElement {
    const section = document.createElement('section');
    fixerLargeur(section, 'offsetWidth', () => largeur);
    enveloppe.appendChild(section);
    return section;
  }

  it('ajuste chaque page séparément (portrait et paysage), marges intérieures déduites', () => {
    fixerLargeur(enveloppe, 'clientWidth', () => 376);
    const portrait = page(LARGEUR_A4);
    const paysage = page(1123);

    const echelles = ajusterPagesALaLargeur(enveloppe, [portrait, paysage]);

    expect(echelles).toEqual([calculerEchelle(360, LARGEUR_A4), calculerEchelle(360, 1123)]);
    expect(portrait.style.getPropertyValue('zoom')).toBe(String(echelles[0]));
    expect(paysage.style.getPropertyValue('zoom')).toBe(String(echelles[1]));
  });

  it('retire le zoom quand la page tient à taille réelle', () => {
    let largeur = 376;
    fixerLargeur(enveloppe, 'clientWidth', () => largeur);
    const p = page(LARGEUR_A4);

    ajusterPagesALaLargeur(enveloppe, [p]);
    expect(p.style.getPropertyValue('zoom')).not.toBe('');

    largeur = 1366;
    ajusterPagesALaLargeur(enveloppe, [p]);
    expect(p.style.getPropertyValue('zoom')).toBe('');
  });
});

describe('DocxViewer : mise à l’échelle des pages rendues', () => {
  let rappelsRedimensionnement: Array<() => void>;
  let deconnexions: number;

  async function genererDocx(pages: number): Promise<Uint8Array> {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    );
    let corps = '';
    for (let i = 0; i < pages; i++) {
      if (i > 0) corps += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      corps += `<w:p><w:r><w:t>Page ${i + 1}</w:t></w:r></w:p>`;
    }
    zip.file(
      'word/document.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body>${corps}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
    );
    return zip.generateAsync({ type: 'uint8array' });
  }

  beforeEach(() => {
    rappelsRedimensionnement = [];
    deconnexions = 0;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(rappel: () => void) {
          rappelsRedimensionnement.push(rappel);
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {
          deconnexions++;
        }
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('réduit les pages à la largeur du téléphone, puis suit les changements de largeur', async () => {
    const octets = await genererDocx(2);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => octets.slice().buffer }),
    );

    let largeurEcran = 360;
    const fixture = TestBed.createComponent(DocxViewer);
    const conteneur: HTMLElement = fixture.nativeElement.querySelector('.nl-docx-viewer__conteneur');
    fixerLargeur(conteneur, 'clientWidth', () => largeurEcran);
    // Les pages docx-preview n'ont pas de largeur sous jsdom : celle d'un A4.
    const offsetWidthOrigine = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.tagName === 'SECTION' ? LARGEUR_A4 : 0;
      },
    });
    // L'enveloppe hérite de la largeur du conteneur ; marges neutralisées
    // pour que l'échelle attendue se lise directement.
    const observateurDom = new MutationObserver(() => {
      const env = conteneur.querySelector<HTMLElement>('.nl-docx-wrapper');
      if (env && !Object.getOwnPropertyDescriptor(env, 'clientWidth')) {
        env.style.padding = '0px';
        fixerLargeur(env, 'clientWidth', () => conteneur.clientWidth);
      }
    });
    observateurDom.observe(conteneur, { childList: true });

    try {
      const totaux: number[] = [];
      fixture.componentInstance.totalCount.subscribe((n) => totaux.push(n));
      fixture.componentRef.setInput('url', 'blob:document-word');
      fixture.detectChanges();
      await vi.waitFor(() => expect(totaux).toEqual([2]), { timeout: 3000 });

      const pages = Array.from(conteneur.querySelectorAll<HTMLElement>('.nl-docx-wrapper > section'));
      expect(pages).toHaveLength(2);
      for (const p of pages) expect(p.style.getPropertyValue('zoom')).toBe(String(calculerEchelle(360, LARGEUR_A4)));

      // Passage sur grand écran : taille réelle, plus de zoom.
      expect(rappelsRedimensionnement).toHaveLength(1);
      largeurEcran = 1366;
      rappelsRedimensionnement[0]!();
      for (const p of pages) expect(p.style.getPropertyValue('zoom')).toBe('');

      // Tablette en portrait : légère réduction.
      largeurEcran = 768;
      rappelsRedimensionnement[0]!();
      for (const p of pages) expect(p.style.getPropertyValue('zoom')).toBe(String(calculerEchelle(768, LARGEUR_A4)));

      fixture.destroy();
      expect(deconnexions).toBe(1);
    } finally {
      observateurDom.disconnect();
      if (offsetWidthOrigine) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidthOrigine);
    }
  });

  it('ne recalcule rien pour un conteneur encore masqué (largeur 0) et attend son affichage', async () => {
    const octets = await genererDocx(1);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => octets.slice().buffer }),
    );
    let largeurEcran = 0;
    const fixture = TestBed.createComponent(DocxViewer);
    const conteneur: HTMLElement = fixture.nativeElement.querySelector('.nl-docx-viewer__conteneur');
    fixerLargeur(conteneur, 'clientWidth', () => largeurEcran);
    const offsetWidthOrigine = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.tagName === 'SECTION' ? LARGEUR_A4 : 0;
      },
    });

    try {
      const totaux: number[] = [];
      fixture.componentInstance.totalCount.subscribe((n) => totaux.push(n));
      fixture.componentRef.setInput('url', 'blob:document-word');
      fixture.detectChanges();
      await vi.waitFor(() => expect(totaux).toEqual([1]), { timeout: 3000 });

      const page = conteneur.querySelector<HTMLElement>('.nl-docx-wrapper > section')!;
      expect(page.style.getPropertyValue('zoom')).toBe('');

      const env = conteneur.querySelector<HTMLElement>('.nl-docx-wrapper')!;
      env.style.padding = '0px';
      fixerLargeur(env, 'clientWidth', () => conteneur.clientWidth);
      largeurEcran = 360;
      rappelsRedimensionnement[0]!();
      expect(page.style.getPropertyValue('zoom')).toBe(String(calculerEchelle(360, LARGEUR_A4)));
    } finally {
      if (offsetWidthOrigine) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidthOrigine);
    }
  });
});

describe('Styles du lecteur Word', () => {
  it('n’utilise pas `:deep()` (syntaxe Vue, ignorée par Angular et rejetée par le navigateur)', async () => {
    // Chemin depuis la racine du projet (dossier de lancement des tests) :
    // `import.meta.url` désigne ici le paquet compilé, pas la source.
    const fs = await import('fs');
    const path = await import('path');
    const chemin = path.join(process.cwd(), 'src/app/features/bibliotheque/docx-viewer/docx-viewer.scss');
    expect(fs.existsSync(chemin), chemin).toBe(true);
    const scss = fs.readFileSync(chemin, 'utf8').replace(/\/\/.*$/gm, '');
    expect(scss).not.toMatch(/:deep\(/);
  });
});
