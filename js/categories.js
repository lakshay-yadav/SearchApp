/**
 * categories.js
 * Defines all searchable institution categories, their OpenStreetMap tag selectors,
 * dashboard tab groupings, and element classification logic.
 */
(function (global) {
  const IFModules = (global.IFModules = global.IFModules || {});

  const TAB_GROUPS = [
    { id: 'all', label: 'All Results', sheetName: 'All Results' },
    { id: 'Schools', label: 'Schools', sheetName: 'Schools' },
    { id: 'Colleges & Universities', label: 'Colleges & Universities', sheetName: 'Colleges' },
    { id: 'Coaching Centres', label: 'Coaching Centres', sheetName: 'Coaching Centres' },
    { id: 'Preschools', label: 'Preschools', sheetName: 'Preschools' },
    { id: 'Water Parks', label: 'Water Parks', sheetName: 'Water Parks' },
    { id: 'Sports Academies', label: 'Sports Academies', sheetName: 'Sports Academies' },
    { id: 'Other Institutions', label: 'Other Institutions', sheetName: 'Other Institutions' }
  ];

  const CATEGORIES = [
    {
      id: 'schools',
      label: 'Schools',
      tabGroup: 'Schools',
      icon: 'graduation-cap',
      defaultChecked: true,
      osmSelectors: ['["amenity"="school"]']
    },
    {
      id: 'colleges',
      label: 'Colleges and Universities',
      tabGroup: 'Colleges & Universities',
      icon: 'landmark',
      defaultChecked: true,
      osmSelectors: ['["amenity"="college"]', '["amenity"="university"]']
    },
    {
      id: 'coaching',
      label: 'Coaching Centres',
      tabGroup: 'Coaching Centres',
      icon: 'book-open-check',
      defaultChecked: true,
      osmSelectors: [
        '["amenity"="prep_school"]',
        '["education"="coaching"]',
        '["amenity"="tuition"]',
        '["amenity"="training"]'
      ]
    },
    {
      id: 'preschools',
      label: 'Preschools and Kindergartens',
      tabGroup: 'Preschools',
      icon: 'baby',
      defaultChecked: true,
      osmSelectors: [
        '["amenity"="kindergarten"]',
        '["amenity"="childcare"]',
        '["education"="preschool"]'
      ]
    },
    {
      id: 'water_parks',
      label: 'Water Parks',
      tabGroup: 'Water Parks',
      icon: 'waves',
      defaultChecked: true,
      osmSelectors: ['["leisure"="water_park"]', '["tourism"="water_park"]']
    },
    {
      id: 'sports',
      label: 'Sports Academies and Sports Centres',
      tabGroup: 'Sports Academies',
      icon: 'trophy',
      defaultChecked: true,
      osmSelectors: [
        '["leisure"="sports_centre"]',
        '["leisure"="sports_hall"]',
        '["club"="sport"]'
      ]
    },
    {
      id: 'dance_music',
      label: 'Dance and Music Academies',
      tabGroup: 'Other Institutions',
      icon: 'music',
      defaultChecked: true,
      osmSelectors: [
        '["amenity"="music_school"]',
        '["amenity"="dancing_school"]',
        '["leisure"="dance"]'
      ]
    },
    {
      id: 'training',
      label: 'Training Institutes',
      tabGroup: 'Other Institutions',
      icon: 'award',
      defaultChecked: true,
      osmSelectors: [
        '["amenity"="training"]',
        '["education"="training"]',
        '["amenity"="language_school"]',
        '["amenity"="driving_school"]',
        '["amenity"="vocational_school"]'
      ]
    },
    {
      id: 'libraries',
      label: 'Libraries',
      tabGroup: 'Other Institutions',
      icon: 'library',
      defaultChecked: true,
      osmSelectors: ['["amenity"="library"]']
    },
    {
      id: 'other_edu',
      label: 'Other Educational Institutions',
      tabGroup: 'Other Institutions',
      icon: 'building-2',
      defaultChecked: true,
      osmSelectors: [
        '["amenity"="research_institute"]',
        '["office"="educational_institution"]',
        '["amenity"="planetarium"]'
      ]
    }
  ];

  const CATEGORY_MAP = new Map(CATEGORIES.map((cat) => [cat.id, cat]));

  const COACHING_KEYWORDS = /\b(coaching|tutorial|tutorials|tuition|classes|jee|neet|upsc|iit|cat|ielts|gate|ssc|banking|study\s*circle|test\s*prep)\b/i;
  const PRESCHOOL_KEYWORDS = /\b(preschool|pre-school|play\s*school|playschool|kindergarten|nursery|montessori|daycare|day\s*care|kidzee|eurokids)\b/i;

  function getCategoryById(id) {
    return CATEGORY_MAP.get(id) || null;
  }

  function classifyElement(tags = {}, selectedCategoryIds = []) {
    const selected = new Set(selectedCategoryIds);
    const amenity = (tags.amenity || '').toLowerCase();
    const leisure = (tags.leisure || '').toLowerCase();
    const tourism = (tags.tourism || '').toLowerCase();
    const education = (tags.education || '').toLowerCase();
    const office = (tags.office || '').toLowerCase();
    const club = (tags.club || '').toLowerCase();
    const name = (tags.name || tags['name:en'] || '').trim();

    if (selected.has('water_parks') && (leisure === 'water_park' || tourism === 'water_park')) {
      return CATEGORY_MAP.get('water_parks');
    }

    if (
      selected.has('preschools') &&
      (amenity === 'kindergarten' ||
        amenity === 'childcare' ||
        education === 'preschool' ||
        (amenity === 'school' && PRESCHOOL_KEYWORDS.test(name)))
    ) {
      return CATEGORY_MAP.get('preschools');
    }

    if (
      selected.has('dance_music') &&
      (amenity === 'music_school' || amenity === 'dancing_school' || leisure === 'dance')
    ) {
      return CATEGORY_MAP.get('dance_music');
    }

    if (selected.has('colleges') && (amenity === 'college' || amenity === 'university')) {
      return CATEGORY_MAP.get('colleges');
    }

    if (selected.has('coaching')) {
      if (amenity === 'prep_school' || education === 'coaching' || amenity === 'tuition') {
        return CATEGORY_MAP.get('coaching');
      }
      if (amenity === 'training' && (!selected.has('training') || COACHING_KEYWORDS.test(name))) {
        return CATEGORY_MAP.get('coaching');
      }
      if ((amenity === 'school' || office === 'educational_institution') && COACHING_KEYWORDS.test(name)) {
        return CATEGORY_MAP.get('coaching');
      }
    }

    if (
      selected.has('training') &&
      (amenity === 'training' ||
        education === 'training' ||
        amenity === 'language_school' ||
        amenity === 'driving_school' ||
        amenity === 'vocational_school')
    ) {
      return CATEGORY_MAP.get('training');
    }

    if (selected.has('libraries') && amenity === 'library') {
      return CATEGORY_MAP.get('libraries');
    }

    if (
      selected.has('sports') &&
      (leisure === 'sports_centre' || leisure === 'sports_hall' || club === 'sport')
    ) {
      return CATEGORY_MAP.get('sports');
    }

    if (selected.has('schools') && amenity === 'school') {
      return CATEGORY_MAP.get('schools');
    }

    if (
      selected.has('other_edu') &&
      (amenity === 'research_institute' || office === 'educational_institution' || amenity === 'planetarium')
    ) {
      return CATEGORY_MAP.get('other_edu');
    }

    return null;
  }

  IFModules.categories = {
    TAB_GROUPS,
    CATEGORIES,
    getCategoryById,
    classifyElement
  };
})(typeof window !== 'undefined' ? window : globalThis);
