/**
 * Repères alimentaires par phase du cycle (SPEC v1.9 §2), d'après le document « Alimentation - cycle menstruel »
 * fourni par l'utilisateur. Contenu repris tel quel (fautes de frappe corrigées), sans ajout.
 */
import type { CyclePhase } from './cycle';

export type AdviceGroup = {
  title: string;
  /** Précision sous le titre (« relaxant », « ne pas sauter de repas »). */
  note?: string;
  items: readonly string[];
};

export type PhaseAdvice = {
  /** Nom court (carte de l'écran Jour). */
  label: string;
  /** Nom du document. */
  title: string;
  emoji: string;
  /** État hormonal du document. */
  hormones: readonly string[];
  groups: readonly AdviceGroup[];
  /** « À limiter » (phase lutéale seulement dans le document). */
  limit?: readonly string[];
};

export const PHASE_ADVICE: Record<CyclePhase, PhaseAdvice> = {
  menstruelle: {
    label: 'Règles',
    title: 'Phase folliculaire, règles',
    emoji: '🩸',
    hormones: ['Œstrogènes bas', 'LH et FSH basses', 'Progestérone basse'],
    groups: [
      {
        title: 'Fer',
        items: [
          'Lentilles', 'Haricots rouges', 'Pois chiches', 'Épinards', 'Tofu', 'Tempeh', "Jaunes d'œufs", 'Chocolat noir 70 %',
          'Graines de courge', 'Quinoa', 'Thym', 'Basilic', 'Menthe', 'Herbes de Provence', 'Cumin', 'Curcuma', 'Persil frais',
          'Origan', 'Sésame', 'Lin', 'Pavot', 'Graines de chia', 'Noix de cajou', 'Noisettes', 'Pistaches', 'Amandes',
          'Tomates séchées', 'Avoine', 'Abricots secs', 'Boudin noir', 'Foie de volaille', 'Poulpe', 'Bœuf', 'Huîtres', 'Spiruline',
        ],
      },
      { title: 'Vitamine C', items: ['Poivrons crus', 'Agrumes', 'Kiwi', 'Fraises', 'Brocolis', 'Persil frais'] },
      {
        title: "Booster l'énergie",
        items: ['Patates douces', 'Riz complet', "Flocons d'avoine", 'Pain complet', 'Pâtes complètes', 'Légumineuses', 'Bananes', 'Fruits rouges'],
      },
      {
        title: 'Réduire les douleurs : magnésium',
        note: 'Relaxant.',
        items: ['Amandes', 'Noix de cajou', 'Avocat', 'Bananes', 'Chocolat noir 70 %'],
      },
      {
        title: 'Anti-inflammatoire : oméga 3',
        items: ['Graines de chia', 'Noix de cajou', 'Huile de colza', 'Maquereau', 'Saumon'],
      },
      {
        title: "Éviter la rétention d'eau et les ballonnements",
        items: ['Eau', 'Infusions, tisanes', 'Thé', 'Yaourt nature', 'Kéfir', 'Concombre', 'Pastèque'],
      },
      {
        title: "Stabiliser l'humeur, limiter les fringales",
        note: 'Ne pas sauter de repas.',
        items: ['Avocat', "Huile d'olive", "Purée d'amandes", 'Graines de tournesol', 'Œufs', 'Avoine', 'Bananes', 'Tofu'],
      },
      { title: 'Viandes', items: ['Bœuf maigre', 'Foie de volaille', 'Agneau', 'Poulet fermier'] },
    ],
  },
  folliculaire: {
    label: 'Folliculaire',
    title: 'Phase folliculaire',
    emoji: '🌱',
    hormones: ['Œstrogènes en hausse', 'LH et FSH basses', 'Progestérone basse'],
    groups: [
      {
        title: 'Fibres et phytonutriments',
        items: [
          'Brocoli', 'Épinards', 'Roquette', 'Chou kale', 'Artichaut', 'Betterave', 'Carottes crues râpées', 'Pomme', 'Poire',
          'Baies', 'Kiwi', 'Grenade', 'Mangue', 'Pomelo', 'Asperges', 'Petits pois',
        ],
      },
      {
        title: "Favorise la production d'œstrogènes",
        items: ['Graines de courge', 'Lentilles', 'Pois chiches', 'Haricots', 'Tofu', 'Tempeh', 'Œufs'],
      },
      {
        title: 'Énergie',
        items: ['Quinoa', 'Avoine', 'Riz basmati ou complet', 'Patate douce', 'Sarrasin', 'Pain complet ou aux graines'],
      },
      {
        title: 'Cerveau et équilibre hormonal',
        items: ['Noix', 'Amandes', 'Avocat', 'Graines de lin ou de chia', "Huile d'olive", 'Huile de colza'],
      },
      {
        title: 'Hydratation et système digestif',
        items: ['Eau', 'Eau citronnée le matin', 'Tisane', 'Smoothie vert'],
      },
      { title: 'Viandes', items: ['Poulet', 'Dinde', 'Bœuf maigre', 'Veau maigre'] },
    ],
  },
  ovulatoire: {
    label: 'Ovulation',
    title: 'Ovulation',
    emoji: '✨',
    hormones: ['Pic de LH', 'Pic de FSH', 'Œstrogènes en baisse'],
    groups: [
      {
        title: 'Riches en antioxydants',
        items: [
          'Fruits rouges (myrtilles, fraises, framboises)', 'Épinards', 'Chou kale', 'Roquette', 'Curcuma', 'Gingembre', 'Persil',
          'Ail', 'Oignon cru',
        ],
      },
      {
        title: 'Hydratants et frais',
        items: [
          'Concombre', 'Laitue', 'Pastèque', 'Melon', 'Céleri', 'Courgette', 'Tomate', 'Smoothie vert', 'Soupe froide',
          'Salades colorées', 'Pomme', 'Pomelo', 'Kiwi', 'Aubergine', 'Oignon', 'Chou-fleur', 'Roquette',
        ],
      },
      {
        title: 'Protéines maigres',
        note: 'Digestion simplifiée.',
        items: ['Œufs', 'Tofu', 'Tempeh', 'Pois chiches', 'Haricots blancs', 'Yaourt nature', 'Kéfir'],
      },
      {
        title: 'Graines et lipides',
        items: ['Graines de sésame', 'Graines de tournesol', 'Amandes', 'Noix', 'Avocat', "Huile d'olive", 'Huile de noix', 'Huile de colza'],
      },
      { title: 'Zinc et B6', items: ['Graines de courge', 'Œufs', 'Noix de cajou', 'Bananes', 'Riz complet'] },
      {
        title: 'Boissons',
        items: ['Eau citronnée', 'Tisane de menthe poivrée, infusion de fenouil', 'Smoothie vert (épinards, pomme, menthe, citron)'],
      },
    ],
  },
  luteale: {
    label: 'Lutéale',
    title: 'Phase lutéale',
    emoji: '🌙',
    hormones: ['Progestérone en hausse', 'Œstrogènes maintenus', 'LH et FSH basses'],
    groups: [
      {
        title: 'Glucides',
        items: ['Patates douces', 'Pommes de terre vapeur', "Flocons d'avoine", 'Quinoa', 'Riz complet', 'Pâtes', 'Légumineuses'],
      },
      {
        title: 'Magnésium et B6',
        items: ['Bananes', 'Avocats', 'Épinards', 'Amandes', 'Noix de cajou', 'Chocolat noir 70 %', 'Graines de tournesol', 'Graines de courge'],
      },
      { title: 'Protéines', items: ['Œufs', 'Légumineuses', 'Tofu', 'Tempeh', 'Poisson', 'Yaourt nature', 'Kéfir'] },
      {
        title: 'Légumes',
        items: [
          'Concombre', 'Céleri', 'Courgette', 'Fenouil', 'Artichaut', 'Asperges', 'Carottes cuites',
          'Infusions (ortie, pissenlit, gingembre, camomille)',
        ],
      },
    ],
    limit: ['Sucres rapides', 'Trop de sel', 'Café en excès'],
  },
};

/** Aliments antioxydants, toutes phases (dernière page du document). */
export const ANTIOXIDANTS = {
  benefits: "Réduisent le stress, favorisent l'ovulation et l'équilibre hormonal, moins de douleurs menstruelles et d'inflammation.",
  groups: [
    {
      title: 'Fruits',
      items: [
        'Açaï en poudre', 'Framboise noire', 'Myrtille sauvage', 'Canneberge', 'Groseille', 'Prune', 'Mûre', 'Framboise', 'Fraise',
        'Datte', 'Cerise', 'Figue', 'Baie de goji', 'Abricot', 'Pomme', 'Poire', 'Orange', 'Avocat', 'Pêche', 'Raisin rouge',
        'Mandarine', 'Mangue', 'Kiwi jaune', 'Nectarine', 'Banane', 'Melon', 'Pastèque',
      ],
    },
    {
      title: 'Légumes',
      items: [
        'Artichaut', 'Chou rouge', 'Chou-fleur violet', 'Brocoli', 'Patate douce', 'Betterave', 'Radis', 'Pomme de terre', 'Asperge',
        'Oignon rouge', 'Épinard', 'Poivron jaune', 'Petits pois', 'Tomate', 'Fenouil', 'Aubergine',
      ],
    },
    {
      title: 'Épices et herbes',
      items: [
        'Clou de girofle', 'Origan séché', 'Romarin séché', 'Thym séché', 'Vanille', 'Curcuma', 'Persil séché', 'Noix de muscade',
        'Cumin', 'Curry', 'Gingembre', 'Poivre blanc', 'Paprika', 'Menthe poivrée', 'Ail en poudre', 'Aneth', 'Cardamome',
        'Coriandre', 'Ciboulette',
      ],
    },
  ] as const satisfies readonly AdviceGroup[],
};
