export type MenuItem = {
  id: string;
  category: string;
  name: string;
  price?: number;
  priceNeedsConfirmation?: boolean;
};

/** Owner-supplied printed menu, transcribed in customer-facing ETB. */
const rows = `Breakfast|Pan Cake|300
Breakfast|French Toast|330
Breakfast|Special Fetira|450
Breakfast|Fasting Fetira|350
Breakfast|Special Chechebsa|440
Breakfast|Fasting Chechebsa|300
Breakfast|Special Ful|400
Breakfast|Normal Ful|300
Breakfast|Scrambled Egg|350
Breakfast|Special Omelette|500
Breakfast|Egg Sandwich|400
Breakfast|Kuanta Firfir|500
Breakfast|Dulet|450
Breakfast|Fasting Firfir|300
Breakfast|Spring Role|480
Breakfast|Egg With Meat|490
Breakfast|Spring Role With Vegetable|350
Traditional dish|Chekena Tibs|600
Traditional dish|Shiro|350
Traditional dish|Tegabino|400
Traditional dish|Shiro With Salad|450
Traditional dish|Go Foodie Combo|2000
Traditional dish|Half Go Foodie Combo|1100
Traditional dish|Fasting Go Foodie Combo|1200
Traditional dish|Half Fasting Combo|700
Traditional dish|Cooked Vegetable|380
Salad&Rice|Fruit Punch|350
Salad&Rice|Mixed Salad|500
Salad&Rice|Chicken Salad|580
Salad&Rice|Avocado Salad|450
Salad&Rice|Tuna Salad|650
Salad&Rice|Special Go Foodie Salad|670
Salad&Rice|Basmati Rice with Bolognese Sauce|500
Salad&Rice|Basmati Rice with Vegetable|400
Salad&Rice|Basmati Rice With Chicken|650
Burger|Chicken Burger|780
Burger|Double Chicken Burger|950
Burger|Go Foodie Burger|800
Burger|Beef Burger|600
Burger|Cheese Burger|650
Burger|Chicken Sandwich|650
Burger|Beef Mortadella & Cheese Sandwich|500
Burger|Egg Burger|600
Burger|Double Burger|950
Burger|Burrito|900
Pizza|Chicken Pizza|850
Pizza|Large Meat Lover Spicy Pizza|750
Pizza|Large Margharitta Pizza|600
Pizza|Tuna Pizza|780
Pizza|Fasting Tuna Pizza|750
Pizza|Large Vegetable Pizza|600
Pizza|Four Season Pizza|900
Pizza|Go Foodie Special Pizza|950
Pizza|Pepperoni Pizza|800
Pizza|Crispy Chicken Pizza|900
Chicken|Chicken Nuggets|850
Chicken|Chicken Sizzling|800
Chicken|Grilled Chicken Breast|830
Chicken|Whole Chicken Roast|3300
Chicken|Half Chicken Roast|1700
Chicken|Stir Fried Chicken|890
Chicken|Chicken Cutlet|960
Chicken|Crispy Chicken|1100
Chicken|Chicken Tibs|900
fish|Fish Goulash|700
fish|Fish Cutlet|650
fish|Fish Finger|700
Speghett&Tagliatelli|Spaghetti With Vegetable|460
Speghett&Tagliatelli|Spaghetti With Tomato Sauce|480
Speghett&Tagliatelli|Spaghetti With Chicken Alfredo Pasta|800
Speghett&Tagliatelli|Spaghetti With Bolognese Sauce|600
Speghett&Tagliatelli|Spaghetti With Tuna Sauce|700
Speghett&Tagliatelli|Spaghetti With Chicken|730
Speghett&Tagliatelli|Grilled Chicken Alfredo|930
Speghett&Tagliatelli|Tagliatelle With Bolognese Sauce|570
Speghett&Tagliatelli|Carbonara Sauce|700
Speghett&Tagliatelli|Classic Beef Lasagna|1000
Speghett&Tagliatelli|Chicken Lasagna|1200
Speghett&Tagliatelli|Noodles|800
Wraps/clubs|Chicken Wraps|730
Wraps/clubs|Tuna Club Sandwich|700
Wraps/clubs|Beef Steak Sandwich|600
Wraps/clubs|Vegetable Sandwich|370
Wraps/clubs|Beef Kebab|700
Wraps/clubs|Chicken Club Sandwich|740
Wraps/clubs|Pepper Steak|600
Wraps/clubs|Beef Wrap|500
Wraps/clubs|Chicken Shawarma|780
Wraps/clubs|Special Shawarma|900
Wraps/clubs|Tuna Wrap|700
Wraps/clubs|Fasting Tuna Sandwich|600
Steak|Classic Grilled Steak|800
Steak|Grill Butter Steak|850
Steak|Beef Roasted Steak|800
Kids Menu|Mini Beef Burger|500
Kids Menu|Chicken Nuggets|850
Kids Menu|Hot Dogs|400
Cake|Strawberry Cake|270
Cake|Chocolate Butter Cake|270
Cake|Chocolate Cake|270
Cake|Opera Cake|270
Cake|White Forest Cake|270
Cake|Black Forest Cake|270
Cake|Caramel Cake|270
Cake|Mingold Cake|270
Cake|Custard Cake|270
Cake|Vanilla Cake|270
Cake|Birouline Cake|270
Cake|Exediblit Cake|270
Cake|Chocolate Torta|2000
Cake|Caramel Torta|2000
Cake|Opera Torta|2000
Cake|White Forest Torta|1850
Cake|Black Forest Torta|1850
Cake|Birouline Torta|2000
Cake|English Cake|200
Cake|Orange Cake|270
Cake|Banana Cake|270
Cake|Carrot Cake|270
Cake|Bokrqna Cake|270
Cake|Cookies 1 Kg|400
Hot drinks|Tea|50
Hot drinks|Coffee|90
Hot drinks|Sprice|90
Hot drinks|Milk|90
Hot drinks|Macchiato|120
Hot drinks|Cappuccino|200
Hot drinks|Espresso|90
Hot drinks|Hot Chocolate|200
Hot drinks|Special Tea|160
Hot drinks|Ginger Tea|80
Hot drinks|Tropical Tea|100
Hot drinks|Lemon Tea|60
Hot drinks|Caramel Frappe|220
Hot drinks|Ice Latte|170
Hot drinks|Cafe Latte|150
Hot drinks|Ice Coffee|130
Hot drinks|Go Foodie Coffee|180
Hot drinks|Fasting Coffee|170
Fruit juice/Mojitos|Lemon With Mint Mojito|250
Fruit juice/Mojitos|Strawberry Mojito|370
Fruit juice/Mojitos|Watermelon Mojito|300
Fruit juice/Mojitos|Watermelon Juice|250
Fruit juice/Mojitos|Classic Mojito With Milk|380
Fruit juice/Mojitos|Mango Smoothie|340
Fruit juice/Mojitos|Papaya Smoothie|320
Fruit juice/Mojitos|Banana Smoothie|280
Fruit juice/Mojitos|Strawberry Smoothie|350
Fruit juice/Mojitos|Banana Milk Shake|280
Fruit juice/Mojitos|Chocolate Smoothie|300
Fruit juice/Mojitos|Milk Shake|300
Fruit juice/Mojitos|Chocolate Shake|380
Fruit juice/Mojitos|Papaya Juice|260
Fruit juice/Mojitos|Avocado Juice|280
Fruit juice/Mojitos|Mango Juice|300
Fruit juice/Mojitos|Special Juice|350
Fruit juice/Mojitos|Mixed Juice|330
Fruit juice/Mojitos|Banana Berry|350
Beverage & Water|Soft Drinks|70
Beverage & Water|Ambo Water|70
Beverage & Water|Water 600 ML|50
Beverage & Water|Water 1 L|60
Takeaway/box/cup|Pizza Box|65
Takeaway/box/cup|Burger Box Big|65
Takeaway/box/cup|Juice Cup|30
Takeaway/box/cup|Coffee Cup|15
Takeaway/box/cup|Aluminum Foil|50
Takeaway/box/cup|Pasta Box|50
Extra|Bread|20
Extra|½ Injera|20
Extra|Mayonnaise|100
Extra|Ketchup|30
Extra|Full Tuna|270
Extra|Half Tuna|140`;

const hiddenCustomerCategories = new Set([
  "Cake", "Beverage & Water", "Fruit juice/Mojitos", "Hot drinks", "Takeaway/box/cup", "Extra",
]);

const sourceRows = rows.split("\n").map((row) => {
  const [category = "", name = "", price = "0"] = row.split("|");
  return { category, name, price: Number(price) };
});

/** Food only for customer ordering; drinks, cakes, packaging and extras stay hidden. */
export const goFoodieMenu: MenuItem[] = sourceRows
  .map((item) => ({
    id: `${item.category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    ...item,
  }))
  .filter((item) => !hiddenCustomerCategories.has(item.category));

export const goFoodieCategories = [...new Set(goFoodieMenu.map((item) => item.category))];
