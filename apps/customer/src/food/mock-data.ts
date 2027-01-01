/**
 * Presentation data for Go Foodie's own café and restaurant. This app is a
 * direct-to-customer ordering surface, not a restaurant marketplace.
 */
export type FoodCategory = {
  id: string;
  label: string;
  menuCategory: string;
  icon: string;
  accent: string;
  surface: string;
};

export type RestaurantPreview = {
  id: "go-foodie";
  name: "Go Foodie Café & Restaurant";
  cuisine: string;
  eta: string;
  deliveryFee: string;
  rating: string;
  badge?: string;
  dish: string;
  visual: string;
  visualInk: string;
  brandIcon: "goFoodie";
  location: { latitude: number; longitude: number; address: string; mapsUrl: string };
};

export const foodCategories: FoodCategory[] = [
  { id: "traditional", label: "Traditional", menuCategory: "Traditional dish", icon: "🍛", accent: "#CD6921", surface: "#FFF0E5" },
  { id: "pizza", label: "Pizza", menuCategory: "Pizza", icon: "🍕", accent: "#B3261E", surface: "#FCEAE7" },
  { id: "burger", label: "Burger", menuCategory: "Burger", icon: "🍔", accent: "#8A5B00", surface: "#F7EBD6" },
  { id: "breakfast", label: "Breakfast", menuCategory: "Breakfast", icon: "🍳", accent: "#B56C00", surface: "#FFF1D6" },
  { id: "pasta", label: "Pasta", menuCategory: "Speghett&Tagliatelli", icon: "🍝", accent: "#B5412E", surface: "#FBE9E4" },
  { id: "chicken", label: "Chicken", menuCategory: "Chicken", icon: "🍗", accent: "#B3261E", surface: "#FCEAE7" },
  { id: "salad", label: "Salad & rice", menuCategory: "Salad&Rice", icon: "🥗", accent: "#1D7A58", surface: "#E0F3EA" },
  { id: "wraps", label: "Wraps", menuCategory: "Wraps/clubs", icon: "🌯", accent: "#8A5B00", surface: "#F7EBD6" },
  { id: "fish", label: "Fish", menuCategory: "fish", icon: "🐟", accent: "#397CA3", surface: "#E8F4FA" },
];

export const restaurants: RestaurantPreview[] = [{
  id: "go-foodie",
  name: "Go Foodie Café & Restaurant",
  cuisine: "Ethiopian · café · restaurant",
  eta: "25–35 min",
  deliveryFee: "Delivery fee shown at checkout",
  rating: "New",
  badge: "Our kitchen",
  dish: "Fresh from Go Foodie",
  visual: "#F8E4CF",
  visualInk: "#713617",
  brandIcon: "goFoodie",
  location: {
    latitude: 8.8709479,
    longitude: 38.8111549,
    address: "Kaliti, Addis Ababa",
    mapsUrl: "https://www.google.com/maps/search/?api=1&query=8.8709479,38.8111549",
  },
}];
