import type { BudgetItem } from './sheet';

export interface SearchMatch {
  item: BudgetItem;
  score: number;
  matchReason: string;
}

interface AssociationRule {
  keywords: string[];
  targetNames: string[];
  targetCategories?: string[];
  label: string;
}

const ASSOCIATIONS: AssociationRule[] = [
  {
    keywords: [
      'coffee', 'starbucks', 'peets', 'philz', 'blue bottle', 'dutch bros', 'dunkin', 'latte', 'espresso',
      'cappuccino', 'cold brew', 'americano', 'matcha', 'boba', 'milk tea', 'tea', 'gong cha', 'tiger sugar',
      'kung fu tea', 'boba guys', 'smoothie', 'acai', 'juice', 'jamba', 'erewhon smoothie',
      'restaurant', 'dinner', 'lunch', 'breakfast', 'brunch', 'takeout', 'take out', 'delivery', 'doordash',
      'ubereats', 'uber eats', 'grubhub', 'postmates', 'caviar', 'sushi', 'omakase', 'ramen', 'udon', 'pho',
      'kbbq', 'korean', 'japanese', 'chinese', 'dim sum', 'dumplings', 'noodles', 'thai', 'vietnamese', 'indian',
      'mexican', 'italian', 'greek', 'mediterranean', 'poke', 'pizza', 'tacos', 'burrito', 'quesadilla',
      'burger', 'fries', 'sandwich', 'deli', 'salad', 'steak', 'seafood', 'wings', 'bbq', 'bistro', 'diner',
      'chipotle', 'sweetgreen', 'cava', 'mendocino farms', 'tender greens', 'panera', 'in n out', 'chick fil a',
      'mcdonalds', 'taco bell', 'panda express', 'shake shack', 'five guys', 'wingstop', 'raising canes',
      'jersey mikes', 'subway', 'wendys', 'popeyes', 'portos', '85c', 'paris baguette', 'crumbl',
      'bakery', 'pastry', 'croissant', 'bagel', 'donut', 'donuts', 'ice cream', 'gelato', 'froyo', 'dessert',
      'cake', 'cookies', 'salt and straw', 'jenis', 'cafe', 'bar', 'pub', 'brewery', 'winery', 'izakaya',
      'drinks', 'cocktail', 'margarita', 'mimosa', 'wine', 'beer', 'happy hour', 'eat out', 'eating out',
      'food', 'meal', 'fast food', 'food truck', 'drive thru',
    ],
    targetNames: ['dining'],
    targetCategories: ['dining & drinks'],
    label: 'Dining & drinks',
  },
  {
    keywords: [
      'grocery', 'groceries', 'trader joes', 'trader joe', 'whole foods', 'erewhon', 'safeway', 'kroger',
      'ralphs', 'sprouts', 'vons', 'pavilions', 'gelsons', 'bristol farms', 'albertsons', 'aldi', 'hmart',
      'h mart', 'mitsuwa', '99 ranch', 'nijiya', 'tokyo central', 'smart and final', 'grocery outlet', 'winco',
      'wegmans', 'publix', 'heb', 'instacart', 'amazon fresh', 'farmers market', 'supermarket', 'market',
      'butcher', 'produce', 'milk', 'oat milk', 'almond milk', 'eggs', 'bread', 'cheese', 'meat', 'chicken',
      'beef', 'pork', 'turkey', 'fish', 'salmon', 'tofu', 'fruit', 'apples', 'bananas', 'berries', 'avocado',
      'veggies', 'vegetables', 'spinach', 'pantry', 'cereal', 'oatmeal', 'granola', 'pasta', 'rice', 'yogurt',
      'butter', 'olive oil', 'spices', 'sauces', 'coffee beans', 'tea bags', 'sparkling water', 'la croix',
      'kombucha', 'seltzer', 'snacks', 'chips', 'crackers', 'hummus', 'nuts', 'frozen food', 'flour', 'sugar',
      'grocery store',
    ],
    targetNames: ['groceries'],
    targetCategories: ['groceries'],
    label: 'Groceries',
  },
  {
    keywords: [
      'gas', 'fuel', 'gasoline', 'petrol', 'shell', 'chevron', 'arco', 'exxon', 'mobil', '76', 'valero',
      'sinclair', 'conoco', 'phillips 66', 'bp', 'sunoco', 'texaco', 'circle k', '7 eleven', 'marathon',
      'speedway', 'costco gas', 'fill up', 'gas station', 'tank', 'ev charging', 'supercharger', 'chargepoint',
      'electrify america',
    ],
    targetNames: ['gas'],
    targetCategories: ['auto & transport'],
    label: 'Fuel & gas',
  },
  {
    keywords: [
      'parking', 'meter', 'garage', 'valet', 'parkmobile', 'spothero', 'paybyphone', 'parking ticket',
      'toll', 'tolls', 'toll road', 'express lane', 'fastrak', 'good to go', 'bridge', 'ezpass',
    ],
    targetNames: ['parking/tolls'],
    targetCategories: ['auto & transport'],
    label: 'Parking & tolls',
  },
  {
    keywords: [
      'oil change', 'oil', 'oil filter', 'air filter', 'coolant', 'transmission', 'tire', 'tires', 'flat tire',
      'tire rotation', 'tire patch', 'discount tire', 'firestone', 'brake', 'brakes', 'brake pads', 'mechanic',
      'car wash', 'detailing', 'wiper', 'wipers', 'windshield', 'headlight', 'taillight', 'smog', 'smog check',
      'alignment', 'car repair', 'auto repair', 'autozone', 'oreilly', 'napa', 'pep boys', 'midas', 'valvoline',
      'jiffy lube', 'car battery', 'jump start', 'tow', 'towing', 'tune up', 'check engine', 'dealership service',
      'car service', 'car inspection',
    ],
    targetNames: ['car maintenance'],
    targetCategories: ['auto & transport'],
    label: 'Car maintenance',
  },
  {
    keywords: [
      'car insurance', 'auto insurance', 'auto policy', 'geico', 'progressive', 'state farm', 'allstate',
      'farmers', 'liberty mutual', 'usaa', 'mercury', 'wawanesa', 'aaa', 'deductible', 'collision',
    ],
    targetNames: ['car insurance'],
    label: 'Car insurance',
  },
  {
    keywords: [
      'dmv', 'registration', 'tags', 'sticker', 'license plate', 'plate renewal', 'real id', 'drivers license',
      'driver license', 'title transfer',
    ],
    targetNames: ['car registration', 'license renewal'],
    label: 'DMV & registration',
  },
  {
    keywords: [
      'cream', 'creams', 'skincare', 'skin care', 'lotion', 'body lotion', 'body butter', 'hand cream',
      'moisturizer', 'sunscreen', 'spf', 'serum', 'essence', 'ampoule', 'cleanser', 'face wash', 'micellar',
      'makeup remover', 'retinol', 'tretinoin', 'differin', 'hyaluronic', 'niacinamide', 'vitamin c serum',
      'peptide', 'salicylic', 'benzoyl', 'acne', 'pimple patch', 'toner', 'exfoliant', 'face oil', 'eye cream',
      'sheet mask', 'clay mask', 'mask', 'cuticle oil', 'lip balm', 'chapstick', 'lip oil', 'lip gloss',
      'lipstick', 'mascara', 'concealer', 'foundation', 'blush', 'bronzer', 'eyeliner', 'brow gel', 'primer',
      'setting spray', 'makeup', 'cosmetics', 'beauty', 'perfume', 'fragrance', 'sephora', 'ulta', 'glossier',
      'cerave', 'cetaphil', 'la roche posay', 'neutrogena', 'kiehls', 'ordinary', 'drunk elephant',
      'summer fridays', 'rhode', 'laneige', 'cosrx', 'innisfree', 'dermatology', 'shampoo', 'conditioner',
      'hair mask', 'leave in', 'dry shampoo', 'hair oil', 'hair care', 'haircare', 'olaplex', 'ouai',
      'kerastase', 'moroccanoil', 'body wash', 'razor', 'shaving cream', 'cotton pads', 'tweezers',
      'vitamin', 'vitamins', 'multivitamin', 'vitamin d', 'vitamin c', 'vitamin b', 'b12', 'folate', 'prenatal',
      'supplement', 'supplements', 'probiotic', 'probiotics', 'prebiotic', 'digestive enzymes', 'magnesium',
      'omega', 'fish oil', 'krill oil', 'coq10', 'turmeric', 'curcumin', 'elderberry', 'collagen', 'protein',
      'whey', 'electrolytes', 'liquid iv', 'lmnt', 'nuun', 'melatonin', 'iron', 'zinc', 'calcium', 'potassium',
      'fiber', 'metamucil', 'creatine', 'ashwagandha', 'l theanine', 'berberine', 'lions mane', 'greens powder',
      'ag1', 'herbal', 'nutrition', 'ritual', 'thorne', 'seed', 'gnc', 'vitamin shoppe', 'iherb',
    ],
    targetNames: ['supplements/creams'],
    targetCategories: ['health & wellness'],
    label: 'Supplements, skincare & creams',
  },
  {
    keywords: [
      'wax', 'waxing', 'european wax', 'ewc', 'brow', 'eyebrow', 'brow lamination', 'brow tint', 'bikini',
      'brazilian', 'underarm', 'sugaring', 'threading', 'laser', 'laser hair', 'electrolysis', 'ipl',
      'hair removal', 'esthetician', 'facial', 'lash lift', 'lash extensions',
    ],
    targetNames: ['waxing'],
    label: 'Waxing & hair removal',
  },
  {
    keywords: [
      'nails', 'nail', 'manicure', 'pedicure', 'mani', 'pedi', 'gel', 'gel x', 'dip powder', 'shellac',
      'builder gel', 'nail salon', 'nail tech', 'nail art', 'polish', 'acrylic', 'press on', 'foot spa',
      'acetone', 'nail file',
    ],
    targetNames: ['mani/pedi'],
    label: 'Nails & mani/pedi',
  },
  {
    keywords: [
      'rx', 'pharmacy', 'cvs', 'walgreens', 'rite aid', 'express scripts', 'goodrx', 'alto', 'capsule',
      'cost plus', 'prescription', 'meds', 'medicine', 'medication', 'pills', 'refill', 'drugstore',
      'inhaler', 'epipen', 'antibiotics', 'allergy meds', 'zyrtec', 'claritin', 'ibuprofen', 'advil', 'tylenol',
      'cold medicine', 'first aid', 'band aids', 'ointment', 'eye drops', 'nasal spray',
    ],
    targetNames: ['medication'],
    label: 'Medication & pharmacy',
  },
  {
    keywords: [
      'copay', 'doctor', 'pcp', 'primary care', 'specialist', 'obgyn', 'dermatologist', 'urgent care', 'clinic',
      'lab', 'labcorp', 'quest', 'bloodwork', 'checkup', 'physician', 'hospital', 'physical therapy', 'pt',
      'chiropractor', 'acupuncture', 'massage therapy', 'xray', 'mri', 'ultrasound', 'kaiser', 'one medical',
      'flu shot', 'vaccine',
    ],
    targetNames: ['medical copay'],
    label: 'Medical visit / copay',
  },
  {
    keywords: [
      'contacts', 'contact lenses', 'lenses', '1800 contacts', 'acuvue', 'dailies', 'biofinity', 'optometrist',
      'eye exam', 'saline', 'solution', 'opti free', 'clear care', 'contact case', 'rewetting drops',
    ],
    targetNames: ['contacts'],
    label: 'Contact lenses',
  },
  {
    keywords: [
      'dentist', 'dental', 'delta dental', 'vision', 'vsp', 'eyemed', 'glasses', 'eyeglasses', 'warby parker',
      'lenscrafters', 'zenni', 'teeth cleaning', 'filling', 'crown', 'cavity', 'fluoride', 'oral surgeon',
      'eye insurance',
    ],
    targetNames: ['dental/vision insurance'],
    label: 'Dental & vision',
  },
  {
    keywords: ['retainer', 'vivera', 'essix', 'orthodontist', 'ortho', 'nightguard', 'mouthguard', 'invisalign', 'polident'],
    targetNames: ['retainer'],
    label: 'Retainer & orthodontics',
  },
  {
    keywords: [
      'clothes', 'clothing', 'shirt', 'tshirt', 't shirt', 'blouse', 'tank top', 'pants', 'trousers', 'jeans',
      'denim', 'shorts', 'dress', 'skirt', 'shoes', 'sneakers', 'running shoes', 'boots', 'sandals', 'loafers',
      'heels', 'flats', 'slides', 'slippers', 'jacket', 'coat', 'trench', 'puffer', 'raincoat', 'blazer',
      'sweater', 'cardigan', 'hoodie', 'bra', 'underwear', 'lingerie', 'socks', 'pajamas', 'robe', 'athleisure',
      'leggings', 'lululemon', 'alo', 'vuori', 'zara', 'uniqlo', 'nordstrom', 'nordstrom rack', 'madewell',
      'aritzia', 'everlane', 'reformation', 'anthropologie', 'free people', 'urban outfitters', 'abercrombie',
      'mango', 'hm', 'gap', 'old navy', 'banana republic', 'jcrew', 'nike', 'adidas', 'new balance', 'hoka',
      'on running', 'birkenstock', 'ugg', 'converse', 'vans', 'patagonia', 'north face', 'rei', 'tj maxx',
      'marshalls', 'thrift', 'vintage', 'dry cleaning', 'tailoring', 'alterations', 'outfit', 'apparel', 'bag',
      'purse', 'handbag', 'tote', 'backpack', 'wallet', 'belt', 'hat', 'beanie', 'scarf', 'gloves', 'swimsuit',
      'sunglasses',
    ],
    targetNames: ['clothes'],
    targetCategories: ['shopping'],
    label: 'Clothing & shoes',
  },
  {
    keywords: [
      'gift', 'gifts', 'present', 'birthday', 'birthday card', 'wedding', 'bridal', 'bridal shower',
      'bachelorette', 'baby shower', 'baby gift', 'engagement', 'anniversary', 'graduation', 'holiday gift',
      'christmas gift', 'secret santa', 'white elephant', 'greeting card', 'hallmark', 'paper source',
      'wrapping paper', 'gift bag', 'ribbon', 'friend', 'friends', 'friendship', 'thank you gift',
      'hostess gift', 'housewarming', 'care package', 'treat a friend', 'split gift',
    ],
    targetNames: ['friendship purchases'],
    label: 'Gifts & friendship',
  },
  {
    keywords: [
      'household', 'soap', 'hand soap', 'bar soap', 'detergent', 'tide', 'gain', 'laundry', 'dryer sheets',
      'fabric softener', 'stain remover', 'paper towels', 'toilet paper', 'tissues', 'kleenex', 'napkins',
      'trash bags', 'sponge', 'cleaning', 'dish soap', 'dawn', 'cascade', 'dishwashing pods', 'lysol', 'clorox',
      'windex', 'swiffer', 'mrs meyers', 'method', 'seventh generation', 'toothpaste', 'toothbrush', 'floss',
      'deodorant', 'foil', 'parchment', 'saran wrap', 'ziploc', 'tupperware', 'food storage', 'target',
      'home goods', 'homegoods', 'ikea', 'crate and barrel', 'cb2', 'west elm', 'pottery barn',
      'williams sonoma', 'container store', 'home depot', 'lowes', 'ace hardware', 'hardware', 'tools', 'tape',
      'glue', 'towel', 'towels', 'bath mat', 'shower curtain', 'sheets', 'bedding', 'duvet', 'comforter',
      'pillow', 'rug', 'curtains', 'kitchen', 'utensils', 'pan', 'plates', 'bowls', 'glassware', 'cutlery',
      'cutting board', 'blender', 'toaster', 'coffee maker', 'brita', 'water filter', 'air filter', 'humidifier',
      'candle', 'diffuser', 'air freshener', 'lightbulb', 'batteries', 'extension cord', 'charger', 'cable',
      'storage', 'organizer', 'hanger', 'broom', 'mop', 'vacuum', 'lint roller', 'step stool',
    ],
    targetNames: ['household goods'],
    label: 'Household essentials',
  },
  {
    keywords: [
      'plant', 'plants', 'houseplant', 'succulent', 'cactus', 'pothos', 'monstera', 'fiddle leaf', 'snake plant',
      'fern', 'orchid', 'herb', 'basil', 'mint', 'potting soil', 'soil', 'perlite', 'bark', 'moss', 'fertilizer',
      'plant food', 'miracle gro', 'neem oil', 'nursery', 'armstrong garden', 'planter', 'terracotta',
      'ceramic pot', 'plant pot', 'plant stand', 'watering can', 'mister', 'grow light', 'pruning', 'garden',
      'flowers', 'bouquet',
    ],
    targetNames: ['plants'],
    label: 'Plants & greenery',
  },
  {
    keywords: [
      'fun', 'treat', 'impulse', 'splurge', 'book', 'books', 'bookstore', 'barnes and noble', 'kindle', 'manga',
      'comic', 'game', 'games', 'board game', 'puzzle', 'nintendo', 'switch', 'steam', 'playstation', 'craft',
      'hobby', 'knitting', 'crochet', 'yarn', 'paint', 'sketchbook', 'coloring book', 'stationery', 'stickers',
      'washi tape', 'journal', 'lego', 'toy', 'plush', 'plushie', 'jellycat', 'squishmallow', 'trinket', 'etsy',
      'amazon', 'decor', 'art', 'poster', 'vinyl', 'record', 'camera', 'film', 'polaroid', 'instax', 'jewelry',
      'earrings', 'necklace', 'ring', 'bracelet', 'watch', 'accessories', 'gadget', 'headphones', 'earbuds',
      'airpods', 'phone case', 'tumbler', 'stanley', 'owala', 'hydro flask', 'mug', 'charm', 'bag charm',
      'keychain', 'enamel pin', 'merch', 'collectible', 'pokemon', 'tcg', 'booster pack', 'sonny', 'angel',
      'sonny angel', 'smiski', 'tinytiny', 'tiny tiny', 'skullpanda', 'labubu', 'dimoo', 'molly', 'hirono',
      'crybaby', 'popmart', 'pop mart', 'blind box', 'gacha', 'gachapon', 'figurine', 'sanrio', 'hello kitty',
      'kuromi', 'cinnamoroll', 'calico critters', 'sylvanian', 'tamagotchi',
    ],
    targetNames: ['fun purchases'],
    label: 'Fun & personal treats',
  },
  {
    keywords: ['costco', 'wholesale', 'club membership', 'costco membership'],
    targetNames: ['costco membership'],
    label: 'Costco membership',
  },
  {
    keywords: [
      'movie', 'movies', 'cinema', 'amc', 'regal', 'cinemark', 'alamo drafthouse', 'imax', 'fandango',
      'concert', 'live music', 'tickets', 'ticketmaster', 'stubhub', 'seatgeek', 'axs', 'broadway', 'musical',
      'ballet', 'opera', 'symphony', 'museum', 'art gallery', 'bowling', 'comedy', 'show', 'theater', 'theatre',
      'escape room', 'mini golf', 'topgolf', 'golf', 'tennis', 'pickleball', 'ice skating', 'roller skating',
      'pottery class', 'cooking class', 'paint and sip', 'trivia', 'zoo', 'aquarium', 'botanical garden',
      'arcade', 'barcade', 'dave and busters', 'festival', 'event', 'recreation', 'activity', 'date night',
      'karaoke', 'dodgers', 'lakers', 'sports game', 'ballgame', 'six flags', 'universal studios', 'knotts',
      'state park', 'national park', 'camping', 'ski', 'snowboard', 'lift ticket',
    ],
    targetNames: ['entertainment'],
    targetCategories: ['entertainment & rec.'],
    label: 'Entertainment & outings',
  },
  {
    keywords: [
      'subscription', 'subscriptions', 'netflix', 'spotify', 'hulu', 'disney plus', 'max', 'hbo', 'peacock',
      'paramount', 'prime video', 'amazon prime', 'crunchyroll', 'icloud', 'apple one', 'apple music',
      'apple tv', 'apple', 'tempdrop', 'clue', 'flo', 'oura', 'whoop', 'youtube', 'youtube premium', 'patreon',
      'audible', 'kindle unlimited', 'app store', 'streaming', 'nyt', 'new york times', 'wsj', 'substack',
      'strava', 'peloton', 'classpass', 'headspace', 'calm', 'duolingo', '1password', 'dropbox', 'google one',
      'chatgpt', 'claude', 'notion',
    ],
    targetNames: ['subscriptions'],
    label: 'Subscriptions',
  },
  {
    keywords: ['disney', 'disneyland', 'disney world', 'magic key', 'theme park'],
    targetNames: ['disney pass'],
    label: 'Disney Pass',
  },
  {
    keywords: [
      'travel', 'flight', 'flights', 'airline', 'delta', 'united', 'american airlines', 'southwest', 'alaska',
      'jetblue', 'spirit', 'frontier', 'hotel', 'marriott', 'hilton', 'hyatt', 'airbnb', 'vrbo', 'resort',
      'hostel', 'booking', 'expedia', 'kayak', 'hopper', 'luggage', 'suitcase', 'carry on', 'baggage fee',
      'checked bag', 'packing cubes', 'vacation', 'trip', 'getaway', 'weekend trip', 'rental car', 'enterprise',
      'hertz', 'avis', 'turo', 'airport', 'airport parking', 'airport lounge', 'cruise', 'travel insurance',
      'esim', 'roaming', 'sightseeing', 'tour', 'excursion', 'souvenir',
      'uber', 'lyft', 'waymo', 'rideshare', 'taxi', 'cab', 'shuttle', 'orca', 'orca card', 'sound transit',
      'transit', 'bart', 'clipper', 'metro', 'subway', 'mta', 'bus', 'train', 'amtrak', 'caltrain', 'ferry',
      'wsf', 'light rail', 'link light rail',
    ],
    targetNames: ['travel'],
    targetCategories: ['travel & vacation'],
    label: 'Travel, rideshare & transit',
  },
  {
    keywords: ['precheck', 'tsa', 'tsa precheck', 'global entry', 'clear', 'nexus'],
    targetNames: ['precheck/global entry'],
    label: 'PreCheck / Global Entry',
  },
  {
    keywords: ['passport', 'passport photo', 'passport renewal'],
    targetNames: ['passport renewal'],
    label: 'Passport renewal',
  },
  {
    keywords: [
      'office supplies', 'office goods', 'amazon business', 'quill', 'uline', 'staples', 'office depot',
      'printer', 'ink', 'toner', 'paper', 'copy paper', 'envelopes', 'stamps', 'usps', 'fedex', 'ups',
      'shipping', 'postage', 'pens', 'pen', 'sharpie', 'highlighters', 'post its', 'sticky notes', 'notebook',
      'notebooks', 'stapler', 'paper clips', 'scissors', 'binder', 'folders', 'labels', 'label maker', 'desk',
      'desk lamp', 'chair', 'monitor', 'keyboard', 'mouse', 'webcam', 'microphone', 'white noise',
      'sound machine', 'tissue box', 'hand sanitizer', 'waiting room', 'play therapy', 'fidgets', 'sand tray',
      'clipboard', 'shredder', 'whiteboard', 'markers',
    ],
    targetNames: ['office goods'],
    label: 'Office supplies & goods',
  },
  {
    keywords: [
      'office maintenance', 'office repair', 'office cleaning', 'janitor', 'cleaning service', 'deep clean',
      'carpet cleaning', 'window cleaning', 'handyman', 'plumber', 'electrician', 'hvac', 'ac repair',
      'locksmith', 'key copy', 'pest control', 'fire extinguisher',
    ],
    targetNames: ['office maintenance'],
    label: 'Office maintenance',
  },
  {
    keywords: [
      'psych', 'test', 'testing', 'assessment', 'protocol', 'record forms', 'scoring', 'testing kit', 'wisc',
      'wais', 'wiat', 'basc', 'brief', 'conners', 'ados', 'vineland', 'mmpi', 'pai', 'mcmi', 'pearson',
      'q interactive', 'wps', 'par', 'mhs', 'eval', 'evaluation',
    ],
    targetNames: ['pearson (psych test)', 'q interactive (psych test)'],
    label: 'Psych testing materials',
  },
  {
    keywords: [
      'ce', 'ceu', 'ceus', 'continuing education', 'continuing ed', 'pesi', 'workshop', 'training', 'webinar',
      'seminar', 'conference', 'course', 'class', 'supervision', 'consultation', 'ethics course', 'certification',
    ],
    targetNames: ['ce classes'],
    label: 'Continuing education',
  },
  {
    keywords: ['wifi', 'wi fi', 'internet', 'comcast', 'xfinity', 'att', 'spectrum', 'verizon', 'fiber', 'router', 'modem'],
    targetNames: ['office internet'],
    label: 'Office internet',
  },
  {
    keywords: ['zoom', 'telehealth', 'video call', 'video conferencing'],
    targetNames: ['zoom'],
    label: 'Zoom',
  },
  {
    keywords: ['word', 'excel', 'powerpoint', 'office 365', 'microsoft 365', 'microsoft', 'outlook', 'onedrive'],
    targetNames: ['microsoft office'],
    label: 'Microsoft Office',
  },
  {
    keywords: ['gmail', 'google workspace', 'gsuite', 'g suite', 'google drive', 'google docs'],
    targetNames: ['google office'],
    label: 'Google Office',
  },
  {
    keywords: ['domain', 'dns', 'website', 'url', 'squarespace', 'registrar'],
    targetNames: ['google domains'],
    label: 'Google Domains',
  },
  {
    keywords: ['cpa', 'bookkeeper', 'accounting', 'accountant', 'payroll'],
    targetNames: ['accountant'],
    label: 'Accountant',
  },
  {
    keywords: ['tax prep', 'tax filing', 'turbotax', 'tax guy', 'tax return'],
    targetNames: ['tax guy'],
    label: 'Tax preparation',
  },
  {
    keywords: ['ehr', 'simplepractice', 'simple practice', 'charting', 'notes software', 'client portal'],
    targetNames: ['simplepractice'],
    label: 'SimplePractice',
  },
  {
    keywords: ['quickbooks', 'intuit', 'bookkeeping', 'invoicing'],
    targetNames: ['quickbooks'],
    label: 'Quickbooks',
  },
  {
    keywords: [
      'malpractice', 'liability insurance', 'trust insurance', 'cph', 'hpso', 'business insurance',
      'general liability', 'cyber insurance', 'hiscox', 'hartford',
    ],
    targetNames: ['professional liability insurance', 'business insurance'],
    label: 'Business & liability insurance',
  },
  {
    keywords: [
      'board of psychology', 'bbs', 'licensing board', 'apa', 'cpa membership', 'psychology today',
      'therapyden', 'directory', 'credentialing', 'professional license', 'association',
    ],
    targetNames: ['professional license', 'professional associations'],
    label: 'Licensing & associations',
  },
  {
    keywords: ['billing', 'biller', 'insurance billing', 'claims', 'managed billing'],
    targetNames: ['managed billing'],
    label: 'Managed billing',
  },
  {
    keywords: ['rent', 'apartment', 'lease', 'landlord', 'office lease'],
    targetNames: ['personal rent', 'office rent'],
    label: 'Rent',
  },
  {
    keywords: ['credit card', 'amex', 'american express', 'chase', 'sapphire', 'annual fee', 'card fee'],
    targetNames: ['amex payment', 'chase payment', 'credit card fees'],
    label: 'Credit cards',
  },
  {
    keywords: ['student loan', 'loans', 'tuition', 'nelnet', 'mohela', 'aidvantage', 'fafsa'],
    targetNames: ['student loan'],
    label: 'Student loan',
  },
  {
    keywords: ['bank fee', 'wire fee', 'overdraft', 'atm fee', 'service fee', 'monthly fee'],
    targetNames: ['bank fees'],
    label: 'Bank fees',
  },
  {
    keywords: ['irs', 'estimated tax', 'quarterly tax', 'federal tax', 'franchise tax', 'ftb', 'city tax', 'state tax'],
    targetNames: ['2026 taxes', '2025 taxes', 'city taxes', 'state taxes'],
    label: 'Taxes',
  },
];

function normalize(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str: string): string[] {
  return normalize(str)
    .split(/[\s/]+/)
    .filter((t) => t.length >= 2);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length];
}

export function searchBudgetItems(items: BudgetItem[], rawQuery: string, limit = 6): SearchMatch[] {
  const query = normalize(rawQuery);
  if (!query) return [];

  const queryTokens = tokenize(query);
  const candidates = items.filter((item) => {
    if (item.type.toLowerCase() === 'income' && !query.includes('income')) return false;
    return true;
  });

  // Evaluate association rules
  const assocBoosts = new Map<string, { score: number; reason: string }>();
  const categoryBoosts = new Map<string, { score: number; reason: string }>();

  for (const rule of ASSOCIATIONS) {
    let bestRuleScore = 0;
    let matchedKeyword = '';

    for (const kw of rule.keywords) {
      if (query === kw) {
        if (95 > bestRuleScore) {
          bestRuleScore = 95;
          matchedKeyword = kw;
        }
      } else if (query.includes(kw) && kw.length >= 3) {
        const s = 82 + Math.min(10, kw.length);
        if (s > bestRuleScore) {
          bestRuleScore = s;
          matchedKeyword = kw;
        }
      } else if (kw.includes(query) && query.length >= 3) {
        const s = 74;
        if (s > bestRuleScore) {
          bestRuleScore = s;
          matchedKeyword = kw;
        }
      } else {
        for (const qt of queryTokens) {
          if (qt === kw) {
            if (88 > bestRuleScore) {
              bestRuleScore = 88;
              matchedKeyword = kw;
            }
          } else if (qt.length >= 4 && kw.length >= 4 && !kw.includes(' ') && editDistance(qt, kw) <= 1) {
            if (70 > bestRuleScore) {
              bestRuleScore = 70;
              matchedKeyword = kw;
            }
          }
        }
      }
    }

    if (bestRuleScore > 0) {
      const reason = `Associated with "${matchedKeyword}" (${rule.label})`;
      for (const target of rule.targetNames) {
        const prev = assocBoosts.get(target);
        if (!prev || bestRuleScore > prev.score) {
          assocBoosts.set(target, { score: bestRuleScore, reason });
        }
      }
      for (const cat of rule.targetCategories ?? []) {
        const prev = categoryBoosts.get(cat);
        const catScore = bestRuleScore - 20;
        if (!prev || catScore > prev.score) {
          categoryBoosts.set(cat, { score: catScore, reason });
        }
      }
    }
  }

  const scored: SearchMatch[] = [];

  for (const item of candidates) {
    const nameNorm = normalize(item.name);
    const catNorm = normalize(item.rocketCategory);
    const notesNorm = normalize(item.notes);
    const nameTokens = tokenize(item.name);
    const notesTokens = tokenize(item.notes);

    let score = 0;
    let reason = '';

    // 1. Direct name matches
    if (nameNorm === query) {
      score = 120;
      reason = 'Exact budget line item';
    } else if (nameNorm.startsWith(query)) {
      score = 108;
      reason = 'Matches line item name';
    } else if (nameNorm.includes(query)) {
      score = 100;
      reason = 'Matches line item name';
    } else if (query.includes(nameNorm) && nameNorm.length >= 3) {
      score = 96;
      reason = 'Matches line item name';
    }

    // 2. Token & fuzzy match on name
    if (score === 0 && queryTokens.length > 0) {
      let tokenHits = 0;
      let fuzzyHits = 0;
      for (const qt of queryTokens) {
        if (nameTokens.some((nt) => nt === qt || nt.startsWith(qt) || (qt.length >= 4 && nt.includes(qt)))) {
          tokenHits++;
        } else if (qt.length >= 4 && nameTokens.some((nt) => editDistance(qt, nt) <= 1)) {
          fuzzyHits++;
        }
      }
      if (tokenHits > 0) {
        score = 82 + (tokenHits / queryTokens.length) * 14;
        reason = 'Matches line item name';
      } else if (fuzzyHits > 0) {
        score = 68 + (fuzzyHits / queryTokens.length) * 10;
        reason = 'Closest spelling match';
      }
    }

    // 3. Notes match (e.g. "tempdrop", "icloud", "Howard")
    if (notesNorm && (notesNorm.includes(query) || queryTokens.some((qt) => notesTokens.includes(qt)))) {
      if (90 > score) {
        score = 90;
        reason = `Mentioned in notes ("${item.notes}")`;
      }
    }

    // 4. Association boost by item name
    const assoc = assocBoosts.get(nameNorm);
    if (assoc && assoc.score > score) {
      score = assoc.score;
      reason = assoc.reason;
    }

    // 5. Rocket Category match or association
    if (catNorm && (catNorm.includes(query) || queryTokens.some((qt) => qt.length >= 3 && catNorm.includes(qt)))) {
      if (65 > score) {
        score = 65;
        reason = `In ${item.rocketCategory} category`;
      }
    }
    const catBoost = categoryBoosts.get(catNorm);
    if (catBoost && catBoost.score > score) {
      score = catBoost.score;
      reason = `${catBoost.reason} · ${item.rocketCategory}`;
    }

    if (score > 0) {
      // Slight tie-breaker preferring active (non-zero) budget lines
      const activeTieBreaker = item.monthly > 0 ? 1 : 0;
      scored.push({
        item,
        score: score + activeTieBreaker,
        matchReason: reason,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.item.monthly - a.item.monthly);
  return scored.slice(0, limit);
}

export const QUICK_SEARCH_EXAMPLES = [
  'coffee',
  'trader joes',
  'skincare',
  'nails',
  'birthday gift',
  'oil change',
  'vitamins',
  'target',
];
