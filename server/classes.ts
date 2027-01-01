/** Short orientation classes taught at City Hall. Correct answers never leave the server. */
export const CLASSES = {
  property: {
    name: 'Property Orientation', minLevel: 3,
    cards: [
      'Buying gives you a home for good. Leasing costs less up front and ends on the date you see before you confirm.',
      'End a lease early and every full unused day is refunded. Your furniture always comes back to your inventory.',
      'Land plots start empty. Choose a blueprint, turn it to face the way you like, and it appears in the city.',
      'You decide who can visit: nobody, friends, or everyone. Homes start private.',
    ],
    quiz: [
      { q: 'What happens to your furniture when a lease ends?', options: ['It is lost', 'It returns to your inventory', 'It is sold'], a: 1 },
      { q: 'Who can visit a brand new home of yours?', options: ['Everyone', 'Only friends', 'Nobody until you change it'], a: 2 },
    ],
  },
  business: {
    name: 'Business Basics', minLevel: 5,
    cards: [
      'A business needs a commercial unit, which you can buy or lease on Market Row.',
      'Stock costs VC. Customers can only buy what is on the shelf, and running out costs a little reputation.',
      'Lower prices bring more customers; higher prices earn more from each. Staff serve more people but take a wage.',
      'Income collects in the till while you are away, for up to eight hours. This is a game: it is not a real investment and VC has no cash value.',
    ],
    quiz: [
      { q: 'What happens if your shelves are empty?', options: ['Customers leave and reputation dips', 'Nothing', 'You are fined'], a: 0 },
      { q: 'What is VC worth in real money?', options: ['It depends on the market', 'Nothing, it is only for the game', 'One rupee each'], a: 1 },
    ],
  },
} as const;
export type ClassId = keyof typeof CLASSES;
