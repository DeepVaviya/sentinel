/**
 * ShopSphere demo catalogue: 108 products in 12 categories. Brands are fictional, prices are realistic
 * Indian retail prices in whole rupees (GST inclusive). Photos are free-to-use Unsplash images
 * (https://unsplash.com/license) chosen without visible real-world brand marks; the storefront falls back
 * to a local placeholder if an image cannot load.
 */
import images from './images.json' with { type: 'json' };

type ImageType = keyof typeof images;

export interface CategorySeed {
  slug: string;
  name: string;
  description: string;
  imageType: ImageType;
}

export const CATEGORIES: CategorySeed[] = [
  { slug: 'audio', name: 'Audio', description: 'Headphones, earbuds and speakers tuned for everyday listening.', imageType: 'headphones' },
  { slug: 'mobiles', name: 'Mobiles & Accessories', description: 'Smartphones, chargers, power banks and cases.', imageType: 'smartphone' },
  { slug: 'computing', name: 'Laptops & Computing', description: 'Laptops, monitors, keyboards and everything for the desk.', imageType: 'laptop' },
  { slug: 'wearables', name: 'Wearables', description: 'Smartwatches and fitness bands that keep up with you.', imageType: 'smartwatch' },
  { slug: 'kitchen', name: 'Home & Kitchen', description: 'Cookware and appliances for Indian kitchens.', imageType: 'cookware' },
  { slug: 'home-decor', name: 'Home Decor', description: 'Lamps, cushions, planters and linen to make a home.', imageType: 'lamp' },
  { slug: 'men', name: 'Men’s Fashion', description: 'Shirts, tees, denim and jackets.', imageType: 'shirt' },
  { slug: 'women', name: 'Women’s Fashion', description: 'Sarees, kurtas, dresses and handbags.', imageType: 'saree' },
  { slug: 'footwear', name: 'Footwear', description: 'Running shoes, sneakers, sandals and formals.', imageType: 'sneakers' },
  { slug: 'beauty', name: 'Beauty & Personal Care', description: 'Fragrance, skincare and grooming.', imageType: 'perfume' },
  { slug: 'sports', name: 'Sports & Fitness', description: 'Gear for the gym, the yoga mat and the cricket pitch.', imageType: 'dumbbell' },
  { slug: 'books', name: 'Books & Stationery', description: 'Notebooks, pens and stories worth reading.', imageType: 'book' },
];

/** [name, brand, imageType, price, mrp, tags, attributes "k=v;k=v", highlights "a|b|c"] */
type Row = [string, string, ImageType, number, number, string, string, string];

const ROWS: Record<string, Row[]> = {
  audio: [
    ['Rockwave 450 Wireless Headphones', 'Auralis', 'headphones', 1499, 3990, 'headphones,wireless,bluetooth,over-ear', 'Colour=Midnight Black;Battery=40 hours;Connectivity=Bluetooth 5.3;Warranty=1 year', '40-hour battery with fast charge|Plush memory-foam ear cushions|Dual-device pairing'],
    ['Studio Pro ANC Headphones', 'Nordtone', 'headphones', 7999, 14999, 'headphones,wireless,anc,noise-cancelling,over-ear', 'Colour=Graphite;Battery=35 hours;Noise cancelling=Hybrid ANC;Warranty=1 year', 'Hybrid active noise cancellation|Hi-Res audio certified|Foldable travel design'],
    ['Pulse Lite On-Ear Headphones', 'Soniq', 'headphones', 999, 2499, 'headphones,wireless,on-ear,budget', 'Colour=Blush Pink;Battery=25 hours;Connectivity=Bluetooth 5.1;Warranty=6 months', 'Lightweight 160 g build|Built-in microphone for calls|Type-C charging'],
    ['Classic Wired Studio Headphones', 'Beatline', 'headphones', 2299, 3499, 'headphones,wired,studio,over-ear', 'Colour=Black;Driver=50 mm;Cable=3 m coiled;Warranty=1 year', 'Flat studio tuning for mixing|Detachable coiled cable|Swivel ear cups'],
    ['Airdots Neo TWS Earbuds', 'Auralis', 'earbuds', 1299, 3490, 'earbuds,tws,wireless,bluetooth', 'Colour=Pearl White;Battery=50 hours with case;Latency=60 ms gaming mode;Warranty=1 year', 'Quad-mic call noise reduction|Low-latency gaming mode|IPX5 sweat resistance'],
    ['Buds Pro ANC Earbuds', 'Nordtone', 'earbuds', 4999, 9999, 'earbuds,tws,anc,noise-cancelling', 'Colour=Carbon Black;Battery=36 hours with case;Noise cancelling=Up to 45 dB;Warranty=1 year', 'Adaptive noise cancellation|Wireless charging case|In-ear detection'],
    ['Boom Go Portable Speaker', 'Soniq', 'speaker', 2499, 4999, 'speaker,bluetooth,portable,waterproof', 'Colour=Slate;Output=20 W;Battery=12 hours;Water resistance=IPX7', 'IPX7 waterproof for poolside|Pair two for stereo|Built-in strap'],
    ['Aura Home Smart Speaker', 'Beatline', 'speaker', 5499, 7999, 'speaker,smart-speaker,wifi,home', 'Colour=Ivory;Output=30 W;Connectivity=Wi-Fi and Bluetooth;Warranty=1 year', 'Room-filling 360-degree sound|Multi-room grouping|Fabric finish'],
    ['Partybox 120 Speaker', 'Auralis', 'speaker', 8999, 15999, 'speaker,party,bluetooth,karaoke', 'Colour=Black;Output=120 W;Battery=10 hours;Inputs=Mic and guitar', 'Karaoke mic input|Light show synced to music|Trolley handle'],
  ],
  mobiles: [
    ['Vexa X5 5G (8 GB, 128 GB)', 'Vexa', 'smartphone', 17999, 21999, 'smartphone,5g,android,camera', 'Display=6.6-inch 120 Hz AMOLED;Camera=50 MP;Battery=5000 mAh;Storage=128 GB', '120 Hz AMOLED display|50 MP OIS main camera|45 W fast charging'],
    ['Vexa X5 Pro 5G (12 GB, 256 GB)', 'Vexa', 'smartphone', 27999, 32999, 'smartphone,5g,android,camera,flagship', 'Display=6.7-inch 144 Hz AMOLED;Camera=200 MP;Battery=5100 mAh;Storage=256 GB', '200 MP camera with 3x zoom|144 Hz curved display|100 W charging'],
    ['Orbit Note 13 (6 GB, 128 GB)', 'Orbit', 'smartphone', 12499, 15999, 'smartphone,android,budget,5g', 'Display=6.5-inch 90 Hz LCD;Camera=48 MP;Battery=6000 mAh;Storage=128 GB', '6000 mAh two-day battery|Expandable storage|Side-mounted fingerprint'],
    ['Kinetic One Compact (8 GB, 256 GB)', 'Kinetic', 'smartphone', 34999, 39999, 'smartphone,compact,5g,flagship', 'Display=6.1-inch OLED;Camera=50 MP;Battery=4500 mAh;Storage=256 GB', 'One-hand friendly 6.1-inch|Clean Android with 4 years of updates|IP68 rated'],
    ['PowerCore 20000 mAh Power Bank', 'Kinetic', 'powerbank', 1799, 3499, 'power-bank,charging,usb-c,travel', 'Capacity=20000 mAh;Output=22.5 W;Ports=2 USB-A, 1 USB-C;Warranty=6 months', '22.5 W fast charging|Charges three devices at once|Airline-safe capacity'],
    ['SlimCharge 10000 mAh Power Bank', 'Orbit', 'powerbank', 999, 1999, 'power-bank,charging,slim,usb-c', 'Capacity=10000 mAh;Output=18 W;Weight=210 g;Warranty=6 months', 'Pocket-thin aluminium body|18 W two-way fast charge|LED level indicator'],
    ['DuraLink Braided USB-C Cable (1.5 m)', 'Vexa', 'charger', 399, 899, 'cable,usb-c,charging,braided', 'Length=1.5 m;Power=60 W;Material=Nylon braid;Warranty=1 year', '10,000-bend tested|60 W power delivery|480 Mbps data'],
    ['GaN 65 W Dual-Port Charger', 'Kinetic', 'charger', 2499, 3999, 'charger,gan,usb-c,fast-charging,laptop', 'Output=65 W;Ports=USB-C and USB-A;Plug=Indian 3-pin;Warranty=1 year', 'Charges a laptop and phone together|Compact GaN design|Over-heat protection'],
    ['ArmorClear Phone Case', 'Orbit', 'phonecase', 499, 999, 'case,phone-case,protective,clear', 'Material=TPU and polycarbonate;Drop protection=2 m;Compatibility=Vexa X5;Colour=Clear', 'Military-grade drop protection|Anti-yellowing clear back|Raised camera lip'],
  ],
  computing: [
    ['Lumen Air 14 Laptop (i5, 16 GB, 512 GB)', 'Lumen', 'laptop', 58990, 72990, 'laptop,ultrabook,windows,office', 'Processor=Intel Core i5 13th gen;Memory=16 GB;Storage=512 GB SSD;Display=14-inch 2.2K', '1.3 kg aluminium chassis|All-day 12-hour battery|Backlit keyboard'],
    ['Lumen Creator 16 Laptop (Ryzen 7, RTX 4060)', 'Lumen', 'laptop', 104990, 124990, 'laptop,creator,gaming,rtx', 'Processor=AMD Ryzen 7;Graphics=RTX 4060 8 GB;Memory=16 GB;Display=16-inch 165 Hz', '165 Hz colour-accurate display|RTX 4060 graphics|Advanced vapour-chamber cooling'],
    ['Northwind Chromebook 11', 'Northwind', 'laptop', 21990, 26990, 'laptop,chromebook,student,budget', 'Processor=MediaTek Kompanio;Memory=4 GB;Storage=64 GB;Display=11.6-inch HD', 'Ideal for school and browsing|10-hour battery|Spill-resistant keyboard'],
    ['Keystone K2 Mechanical Keyboard', 'Keystone', 'keyboard', 4499, 6999, 'keyboard,mechanical,wireless,hot-swap', 'Switches=Brown tactile;Layout=75%;Connectivity=Bluetooth and USB-C;Backlight=RGB', 'Hot-swappable switches|Bluetooth multi-device|Gasket-mounted typing feel'],
    ['Keystone Low Profile Keyboard', 'Keystone', 'keyboard', 2999, 4499, 'keyboard,wireless,low-profile,office', 'Switches=Low-profile red;Layout=Full size;Battery=3 months;Warranty=1 year', 'Quiet low-profile switches|Three-device switching|Slim aluminium top'],
    ['Glide Pro Wireless Mouse', 'Northwind', 'mouse', 1299, 2499, 'mouse,wireless,ergonomic,office', 'DPI=4000;Battery=70 days;Connectivity=2.4 GHz and Bluetooth;Buttons=6', 'Silent clicks|Ergonomic right-hand shape|Multi-device'],
    ['Vector Gaming Mouse', 'Keystone', 'mouse', 1999, 3499, 'mouse,gaming,rgb,wired', 'DPI=16000;Weight=63 g;Polling=1000 Hz;Lighting=RGB', 'Ultralight 63 g shell|Flawless 16K sensor|Paracord cable'],
    ['Lumen View 27 QHD Monitor', 'Lumen', 'monitor', 18999, 26999, 'monitor,qhd,ips,office,27-inch', 'Size=27 inch;Resolution=2560 x 1440;Refresh=75 Hz;Panel=IPS', 'QHD clarity for spreadsheets|99% sRGB colour|Height-adjustable stand'],
    ['Northwind Tab 11 (8 GB, 128 GB)', 'Northwind', 'tablet', 19999, 24999, 'tablet,android,study,entertainment', 'Display=11-inch 2K;Memory=8 GB;Storage=128 GB;Battery=8000 mAh', 'Quad speakers for movies|Stylus support|Kids mode'],
  ],
  wearables: [
    ['Pulsefit Active Smartwatch', 'Pulsefit', 'smartwatch', 2499, 5999, 'smartwatch,fitness,bluetooth-calling,amoled', 'Display=1.43-inch AMOLED;Battery=7 days;Water resistance=IP68;Calling=Bluetooth', 'Bluetooth calling|100+ sports modes|SpO2 and heart-rate monitoring'],
    ['Pulsefit Pro GPS Smartwatch', 'Pulsefit', 'smartwatch', 8999, 12999, 'smartwatch,gps,running,amoled', 'Display=1.5-inch AMOLED;GPS=Dual-band;Battery=14 days;Water resistance=5 ATM', 'Dual-band GPS for runners|Training load insights|Offline maps'],
    ['Chronex Classic Hybrid Watch', 'Chronex', 'smartwatch', 6499, 8999, 'smartwatch,hybrid,classic,steel', 'Case=Stainless steel 42 mm;Battery=30 days;Strap=Leather;Water resistance=5 ATM', 'Analogue hands with smart alerts|Month-long battery|Sapphire-coated glass'],
    ['Chronex Edge Smartwatch', 'Chronex', 'smartwatch', 11999, 15999, 'smartwatch,premium,amoled,esim', 'Display=1.6-inch LTPO AMOLED;Connectivity=eSIM;Battery=3 days;Case=Titanium', 'Standalone eSIM calling|Titanium case|ECG app'],
    ['Pulsefit Band 8', 'Pulsefit', 'fitnessband', 1999, 3499, 'fitness-band,tracker,sleep,amoled', 'Display=1.1-inch AMOLED;Battery=16 days;Water resistance=5 ATM;Weight=16 g', 'Sleep stage tracking|16-day battery|Stress monitoring'],
    ['Pulsefit Band Lite', 'Pulsefit', 'fitnessband', 1199, 1999, 'fitness-band,tracker,budget', 'Display=0.96-inch colour;Battery=12 days;Water resistance=IP68;Weight=14 g', 'Step and calorie tracking|Call and message alerts|Feather-light'],
    ['Chronex Fit Band Orange', 'Chronex', 'fitnessband', 2299, 3299, 'fitness-band,tracker,swim,orange', 'Display=1.47-inch AMOLED;Battery=10 days;Water resistance=5 ATM;Colour=Sunset Orange', 'Swim stroke detection|Vivid AMOLED|Quick-release strap'],
    ['Pulsefit Kids Smartwatch', 'Pulsefit', 'smartwatch', 3499, 4999, 'smartwatch,kids,gps,safety', 'GPS=Yes;Calling=4G;Battery=2 days;Water resistance=IP67', 'Live location for parents|SOS button|School mode'],
    ['Chronex Sport Silicone Strap 22 mm', 'Chronex', 'smartwatch', 599, 999, 'strap,accessory,silicone,smartwatch', 'Width=22 mm;Material=Silicone;Colour=Charcoal;Fit=Wrist 140-210 mm', 'Sweat-proof silicone|Quick-release pins|Fits most 22 mm watches'],
  ],
  kitchen: [
    ['Tavaa Stainless Steel Pressure Cooker 5 L', 'Tavaa', 'pressurecooker', 2499, 3450, 'pressure-cooker,cookware,stainless-steel,induction', 'Capacity=5 L;Material=Stainless steel;Induction=Yes;Warranty=5 years', 'Induction and gas compatible|Triple-layer base|Safety valve and gasket release'],
    ['Saffron Home Aluminium Pressure Cooker 3 L', 'Saffron Home', 'pressurecooker', 1299, 1795, 'pressure-cooker,cookware,aluminium', 'Capacity=3 L;Material=Hard anodised aluminium;Induction=No;Warranty=5 years', 'Hard anodised for even heat|Compact for small families|ISI certified'],
    ['Kitchenova Mixer Grinder 750 W', 'Kitchenova', 'mixer', 3499, 5999, 'mixer-grinder,appliance,kitchen,blender', 'Power=750 W;Jars=3;Speed=3 settings;Warranty=2 years', 'Three stainless steel jars|Overload protection|Grinds idli batter smoothly'],
    ['Kitchenova Digital Air Fryer 4.2 L', 'Kitchenova', 'airfryer', 5999, 8999, 'air-fryer,appliance,healthy-cooking', 'Capacity=4.2 L;Power=1500 W;Presets=8;Warranty=2 years', '90% less oil|8 one-touch presets|Dishwasher-safe basket'],
    ['Saffron Home Electric Kettle 1.5 L', 'Saffron Home', 'kettle', 1099, 1995, 'kettle,appliance,tea,stainless-steel', 'Capacity=1.5 L;Power=1500 W;Material=Stainless steel;Auto shut-off=Yes', 'Boils in under 4 minutes|Auto shut-off and boil-dry protection|Cool-touch handle'],
    ['Tavaa Glass Gooseneck Kettle 1 L', 'Tavaa', 'kettle', 2299, 2999, 'kettle,pour-over,coffee,tea', 'Capacity=1 L;Power=1200 W;Material=Borosilicate glass;Temperature=Variable', 'Precise pour-over spout|Five temperature presets|Keep-warm mode'],
    ['Tavaa Non-Stick Cookware Set (3 pc)', 'Tavaa', 'cookware', 1899, 3299, 'cookware,non-stick,kadai,tawa,induction', 'Pieces=Kadai, tawa, frying pan;Coating=PFOA-free;Induction=Yes;Warranty=1 year', 'PFOA-free granite coating|Induction base|Cool-touch handles'],
    ['Saffron Home Cast Iron Tawa 28 cm', 'Saffron Home', 'cookware', 1199, 1799, 'cookware,cast-iron,tawa,dosa', 'Diameter=28 cm;Material=Pre-seasoned cast iron;Induction=Yes;Weight=2.4 kg', 'Pre-seasoned for crisp dosas|Lifetime durability|Naturally non-stick with use'],
    ['Kitchenova Drip Coffee Maker', 'Kitchenova', 'coffee', 3999, 5499, 'coffee-maker,appliance,coffee', 'Capacity=6 cups;Power=800 W;Filter=Reusable mesh;Warranty=1 year', 'Brews 6 cups|Anti-drip pause|Keep-warm hotplate'],
  ],
  'home-decor': [
    ['Haveli Home Wooden Table Lamp', 'Haveli Home', 'lamp', 1899, 2999, 'lamp,lighting,wood,bedside', 'Material=Sheesham wood;Shade=Linen;Bulb=E27 (not included);Height=42 cm', 'Hand-finished sheesham base|Warm diffused light|Inline switch'],
    ['Mitti & Co Ceramic Bedside Lamp', 'Mitti & Co', 'lamp', 1499, 2299, 'lamp,lighting,ceramic,bedside', 'Material=Ceramic;Colour=Ivory;Bulb=E14 (not included);Height=35 cm', 'Glazed ceramic body|Soft ambient glow|Compact for nightstands'],
    ['Loomcraft Wave LED Lamp', 'Loomcraft', 'lamp', 2799, 3999, 'lamp,lighting,led,modern', 'Material=Oak veneer;Light=Integrated LED 8 W;Colour temperature=2700 K;Dimmable=Yes', 'Sculpted wave design|Dimmable warm LED|USB-C powered'],
    ['Loomcraft Handwoven Cushion Covers (Set of 2)', 'Loomcraft', 'cushion', 799, 1299, 'cushion,cover,cotton,handwoven', 'Size=16 x 16 in;Material=Cotton;Pattern=Stripe;Closure=Zip', 'Handwoven cotton|Hidden zip|Machine washable'],
    ['Haveli Home Velvet Cushion Covers (Set of 5)', 'Haveli Home', 'cushion', 1299, 2499, 'cushion,cover,velvet,festive', 'Size=16 x 16 in;Material=Velvet;Colours=Assorted jewel tones;Closure=Zip', 'Rich jewel-tone velvet|Set of five|Festive-ready'],
    ['Mitti & Co Minimal Wall Clock', 'Mitti & Co', 'clock', 999, 1799, 'clock,wall-clock,minimal,silent', 'Diameter=30 cm;Movement=Silent sweep;Material=MDF and glass;Battery=1 x AA', 'Silent non-ticking movement|Minimal numerals|Easy to hang'],
    ['Mitti & Co Ceramic Planter (Medium)', 'Mitti & Co', 'planter', 699, 1199, 'planter,pot,ceramic,plants', 'Diameter=15 cm;Material=Glazed ceramic;Drainage=Yes;Colour=Teal', 'Drainage hole with saucer|Hand-glazed finish|Indoor and balcony use'],
    ['Haveli Home Terracotta Planter Set (3 pc)', 'Haveli Home', 'planter', 1199, 1899, 'planter,pot,terracotta,plants,set', 'Sizes=10, 13 and 16 cm;Material=Terracotta;Drainage=Yes;Finish=Natural', 'Breathable terracotta|Three nesting sizes|Handmade in India'],
    ['Loomcraft Percale Bedsheet Set (King)', 'Loomcraft', 'bedsheet', 2499, 3999, 'bedsheet,bedding,cotton,king', 'Size=King 274 x 274 cm;Thread count=300 TC;Material=100% cotton;Includes=2 pillow covers', 'Crisp 300 TC percale|Breathable for Indian summers|Two pillow covers included'],
  ],
  men: [
    ['Urban Thread Oxford Shirt', 'Urban Thread', 'shirt', 1299, 2199, 'shirt,formal,cotton,oxford', 'Fit=Slim;Material=100% cotton;Sleeve=Full;Care=Machine wash', 'Breathable Oxford cotton|Button-down collar|Office to weekend'],
    ['Ridgeway Linen Shirt', 'Ridgeway', 'shirt', 1799, 2999, 'shirt,linen,casual,summer', 'Fit=Regular;Material=Linen blend;Sleeve=Full;Care=Gentle wash', 'Cool linen blend|Relaxed regular fit|Mother-of-pearl buttons'],
    ['Khadi Lane Checked Shirt', 'Khadi Lane', 'shirt', 1499, 2499, 'shirt,checked,khadi,casual', 'Fit=Regular;Material=Handspun khadi cotton;Sleeve=Full;Care=Hand wash', 'Handspun khadi|Classic checks|Supports artisan weavers'],
    ['Urban Thread Essential Crew Tee (Pack of 2)', 'Urban Thread', 'tshirt', 799, 1398, 'tshirt,cotton,basics,crew-neck', 'Fit=Regular;Material=180 GSM cotton;Pack=2;Colours=Black and Sage', 'Combed 180 GSM cotton|Pre-shrunk|Everyday basics'],
    ['Ridgeway Graphic Tee', 'Ridgeway', 'tshirt', 599, 999, 'tshirt,graphic,cotton,casual', 'Fit=Oversized;Material=100% cotton;Print=Screen print;Care=Machine wash', 'Oversized street fit|Soft screen print|Ribbed collar'],
    ['Ridgeway V-Neck Tee (Pack of 3)', 'Ridgeway', 'tshirt', 999, 1797, 'tshirt,v-neck,basics,cotton', 'Fit=Slim;Material=Cotton modal;Pack=3;Colours=Black, Grey, Brown', 'Cotton-modal softness|Three neutral colours|Holds shape after washes'],
    ['Urban Thread Slim Fit Stretch Jeans', 'Urban Thread', 'jeans', 1999, 3299, 'jeans,denim,slim-fit,stretch', 'Fit=Slim;Material=Cotton with 2% elastane;Rise=Mid;Wash=Indigo', 'Comfort stretch denim|Classic five-pocket|Fade-resistant indigo'],
    ['Ridgeway Relaxed Straight Jeans', 'Ridgeway', 'jeans', 2299, 3499, 'jeans,denim,straight-fit,relaxed', 'Fit=Relaxed straight;Material=100% cotton;Rise=Mid;Wash=Light blue', 'Rigid 100% cotton denim|Relaxed straight leg|Vintage light wash'],
    ['Ridgeway Denim Trucker Jacket', 'Ridgeway', 'jacket', 2999, 4999, 'jacket,denim,trucker,winter', 'Fit=Regular;Material=Cotton denim;Closure=Buttons;Wash=Mid blue', 'Timeless trucker cut|Chest flap pockets|Layer-friendly'],
  ],
  women: [
    ['Rangreza Banarasi Silk Saree', 'Rangreza', 'saree', 6999, 11999, 'saree,silk,banarasi,festive,wedding', 'Fabric=Silk blend;Length=5.5 m with 0.8 m blouse piece;Work=Zari weave;Care=Dry clean', 'Zari-woven Banarasi motifs|Includes blouse piece|Festive and wedding wear'],
    ['Silk Route Cotton Handloom Saree', 'Silk Route', 'saree', 2499, 3999, 'saree,cotton,handloom,daily-wear', 'Fabric=Handloom cotton;Length=5.5 m with blouse piece;Work=Woven border;Care=Hand wash', 'Breathable handloom cotton|Contrast woven border|Everyday elegance'],
    ['Aanya Chiffon Printed Saree', 'Aanya', 'saree', 1499, 2499, 'saree,chiffon,printed,party', 'Fabric=Chiffon;Length=5.5 m with blouse piece;Print=Floral;Care=Gentle wash', 'Lightweight flowing chiffon|Floral prints|Easy to drape'],
    ['Rangreza Embroidered Kurta Set', 'Rangreza', 'kurta', 2799, 4599, 'kurta,ethnic,embroidered,festive', 'Fabric=Rayon;Includes=Kurta, pant, dupatta;Fit=Straight;Care=Hand wash', 'Thread-embroidered yoke|Three-piece set|Festive ready'],
    ['Aanya Cotton A-Line Kurta', 'Aanya', 'kurta', 999, 1799, 'kurta,cotton,a-line,daily-wear', 'Fabric=Cotton;Fit=A-line;Length=Calf;Care=Machine wash', 'Soft breathable cotton|Flattering A-line|Office and everyday'],
    ['Aanya Floral Midi Dress', 'Aanya', 'dress', 1899, 2999, 'dress,midi,floral,western', 'Fabric=Georgette;Fit=Fit and flare;Length=Midi;Care=Gentle wash', 'Fluttery georgette|Tie-waist detail|Brunch to evening'],
    ['Silk Route Satin Evening Dress', 'Silk Route', 'dress', 3499, 5499, 'dress,satin,evening,party', 'Fabric=Satin;Fit=Slip;Length=Maxi;Care=Dry clean', 'Liquid satin drape|Adjustable straps|Evening statement'],
    ['Silk Route Leather Tote Bag', 'Silk Route', 'handbag', 3999, 6499, 'handbag,tote,leather,office', 'Material=Genuine leather;Compartments=3;Laptop sleeve=Up to 14 inch;Colour=Tan', 'Full-grain leather|Fits a 14-inch laptop|Magnetic closure'],
    ['Aanya Quilted Sling Bag', 'Aanya', 'handbag', 1599, 2599, 'handbag,sling,quilted,party', 'Material=Vegan leather;Strap=Chain and leather;Size=Small;Colour=Beige', 'Quilted vegan leather|Detachable chain strap|Fits phone and cards'],
  ],
  footwear: [
    ['Stridex Velocity Running Shoes', 'Stridex', 'runningshoes', 3499, 5999, 'shoes,running,sports,cushioned', 'Upper=Engineered mesh;Midsole=EVA foam;Drop=8 mm;Weight=260 g', 'Responsive foam midsole|Breathable mesh|Reflective details'],
    ['Stridex Marathon Elite Runners', 'Stridex', 'runningshoes', 7999, 11999, 'shoes,running,carbon-plate,race', 'Upper=Knit;Midsole=Nitrogen foam with carbon plate;Drop=8 mm;Weight=210 g', 'Carbon-plated propulsion|Race-day lightweight|Grippy rubber outsole'],
    ['Trailborn Everyday Sneakers', 'Trailborn', 'sneakers', 2499, 3999, 'shoes,sneakers,casual,white', 'Upper=Synthetic leather;Sole=Rubber cupsole;Colour=White;Closure=Laces', 'Clean white cupsole|Cushioned insole|Goes with everything'],
    ['Trailborn Retro Court Sneakers', 'Trailborn', 'sneakers', 2999, 4499, 'shoes,sneakers,retro,suede', 'Upper=Suede and mesh;Sole=Rubber;Colour=Pastel;Closure=Laces', 'Retro court silhouette|Suede overlays|Padded collar'],
    ['Stridex Canvas High-Tops', 'Stridex', 'sneakers', 1799, 2499, 'shoes,sneakers,canvas,high-top', 'Upper=Canvas;Sole=Vulcanised rubber;Colour=Maroon;Closure=Laces', 'Classic canvas high-top|Vulcanised grip|Lightweight'],
    ['Mochi Works Leather Slides', 'Mochi Works', 'sandals', 1299, 1999, 'sandals,slides,leather,casual', 'Upper=Genuine leather;Footbed=Cushioned;Colour=Tan;Closure=Slip-on', 'Soft leather straps|Contoured footbed|Handcrafted'],
    ['Mochi Works Kolhapuri Sandals', 'Mochi Works', 'sandals', 999, 1599, 'sandals,kolhapuri,ethnic,leather', 'Upper=Vegetable-tanned leather;Sole=Leather;Colour=Natural;Closure=Toe loop', 'Traditional Kolhapuri craft|Vegetable-tanned leather|Pairs with ethnic wear'],
    ['Trailborn Trek Sandals', 'Trailborn', 'sandals', 1999, 2999, 'sandals,outdoor,trek,velcro', 'Upper=Webbing;Sole=Lug rubber;Colour=Black;Closure=Hook and loop', 'Adjustable three-point straps|Lugged outsole|Quick-dry webbing'],
    ['Mochi Works Oxford Formal Shoes', 'Mochi Works', 'formalshoes', 3999, 5999, 'shoes,formal,leather,oxford,office', 'Upper=Full-grain leather;Sole=Leather and rubber;Colour=Brown;Closure=Laces', 'Hand-burnished leather|Goodyear-style welt|Cushioned insole'],
  ],
  beauty: [
    ['Ferne Oud Noir Eau de Parfum 100 ml', 'Ferne', 'perfume', 2999, 4500, 'perfume,fragrance,oud,unisex', 'Volume=100 ml;Notes=Oud, amber, saffron;Concentration=Eau de parfum;Longevity=8+ hours', 'Rich oud and saffron|Long-lasting 8+ hours|Hand-finished glass bottle'],
    ['Ferne Citrus Bloom Eau de Toilette 50 ml', 'Ferne', 'perfume', 1499, 2200, 'perfume,fragrance,citrus,fresh', 'Volume=50 ml;Notes=Bergamot, neroli, musk;Concentration=Eau de toilette;Longevity=4-6 hours', 'Fresh citrus opening|Day-time friendly|Travel-size bottle'],
    ['Veda Botanica Rose Attar 10 ml', 'Veda Botanica', 'perfume', 899, 1299, 'attar,fragrance,rose,alcohol-free', 'Volume=10 ml;Notes=Kannauj rose;Type=Alcohol-free attar;Longevity=6+ hours', 'Traditional Kannauj rose|Alcohol-free|Roll-on applicator'],
    ['Glowlab 10% Niacinamide Serum 30 ml', 'Glowlab', 'serum', 599, 799, 'skincare,serum,niacinamide,acne', 'Volume=30 ml;Key ingredient=10% niacinamide, 1% zinc;Skin type=Oily and combination;Fragrance=Free', 'Targets blemishes and pores|Fragrance-free|Dermatologically tested'],
    ['Glowlab Vitamin C Brightening Serum 30 ml', 'Glowlab', 'serum', 699, 999, 'skincare,serum,vitamin-c,brightening', 'Volume=30 ml;Key ingredient=10% vitamin C;Skin type=All;Fragrance=Free', 'Brightens dull skin|Stable vitamin C|Lightweight texture'],
    ['Veda Botanica Kumkumadi Face Oil 30 ml', 'Veda Botanica', 'serum', 1299, 1799, 'skincare,face-oil,ayurvedic,kumkumadi', 'Volume=30 ml;Key ingredient=Saffron and 16 herbs;Skin type=Dry and normal;Origin=Ayurvedic', 'Classical Ayurvedic recipe|Saffron-infused|Overnight glow'],
    ['Glowlab Ionic Hair Dryer 1600 W', 'Glowlab', 'hairdryer', 1999, 3499, 'hair-dryer,haircare,appliance,ionic', 'Power=1600 W;Settings=3 heat, 2 speed;Technology=Ionic;Warranty=2 years', 'Ionic frizz control|Cool-shot button|Foldable handle'],
    ['Ferne Pro Beard Trimmer', 'Ferne', 'trimmer', 1599, 2499, 'trimmer,grooming,beard,men', 'Runtime=90 minutes;Length settings=40;Charging=USB-C;Water resistance=IPX7', '40 precise length settings|90-minute runtime|Washable head'],
    ['Ferne Foil Electric Shaver', 'Ferne', 'trimmer', 3499, 4999, 'shaver,grooming,electric,men', 'Runtime=60 minutes;Heads=Triple foil;Charging=USB-C;Wet and dry=Yes', 'Close triple-foil shave|Wet and dry use|Travel lock'],
  ],
  sports: [
    ['Fitzone TPE Yoga Mat 6 mm', 'Fitzone', 'yogamat', 999, 1999, 'yoga,mat,fitness,non-slip', 'Thickness=6 mm;Material=TPE;Size=183 x 61 cm;Includes=Carry strap', 'Non-slip double texture|Joint-friendly cushioning|Carry strap included'],
    ['Fitzone Cork Yoga Mat 5 mm', 'Fitzone', 'yogamat', 2499, 3499, 'yoga,mat,cork,eco-friendly', 'Thickness=5 mm;Material=Natural cork and rubber;Size=183 x 61 cm;Grip=Improves with sweat', 'Natural cork surface|Grip improves with sweat|Antimicrobial'],
    ['Fitzone Hex Dumbbells (2 x 5 kg)', 'Fitzone', 'dumbbell', 1999, 2999, 'dumbbells,weights,strength,home-gym', 'Weight=5 kg each;Material=Rubber-coated cast iron;Pair=Yes;Handle=Knurled chrome', 'Rubber hex ends do not roll|Knurled grip|Floor-friendly'],
    ['Fitzone Adjustable Dumbbell 24 kg', 'Fitzone', 'dumbbell', 12999, 17999, 'dumbbells,adjustable,strength,home-gym', 'Range=2.5-24 kg;Increments=15;Material=Steel and nylon;Tray=Included', 'Replaces 15 dumbbells|Dial-select weight|Compact storage tray'],
    ['Summit Gear Chrome Dumbbell Pair (2 x 2.5 kg)', 'Summit Gear', 'dumbbell', 999, 1499, 'dumbbells,weights,chrome,beginner', 'Weight=2.5 kg each;Material=Chrome steel;Pair=Yes;Handle=Contoured', 'Polished chrome finish|Ideal for toning|Compact'],
    ['Pitchmaster English Willow Cricket Bat', 'Pitchmaster', 'cricket', 7999, 11999, 'cricket,bat,english-willow,professional', 'Willow=English willow Grade 2;Size=Short handle;Weight=1180-1220 g;Includes=Cover', 'Grade 2 English willow|Thick edges, mid sweet spot|Knocked-in and ready'],
    ['Pitchmaster Kashmir Willow Cricket Bat', 'Pitchmaster', 'cricket', 1999, 2999, 'cricket,bat,kashmir-willow,practice', 'Willow=Kashmir willow;Size=Short handle;Weight=1150-1200 g;Includes=Cover', 'Durable Kashmir willow|Great for practice|Comfortable grip'],
    ['Summit Gear Insulated Steel Bottle 1 L', 'Summit Gear', 'bottle', 999, 1499, 'bottle,insulated,steel,hydration', 'Capacity=1 L;Insulation=Cold 24 h, hot 12 h;Material=304 stainless steel;Lid=Leak-proof', 'Keeps cold for 24 hours|Leak-proof lid|BPA-free'],
    ['Summit Gear Trail Backpack 30 L', 'Summit Gear', 'backpack', 2499, 3999, 'backpack,trekking,travel,water-resistant', 'Capacity=30 L;Material=Ripstop nylon;Rain cover=Included;Laptop sleeve=15.6 inch', 'Water-resistant ripstop|Ventilated back panel|Rain cover included'],
  ],
  books: [
    ['Inkwell Dotted Hardbound Notebook A5', 'Inkwell', 'notebook', 449, 599, 'notebook,stationery,journal,dotted', 'Size=A5;Pages=192;Paper=100 GSM;Binding=Lay-flat', '100 GSM fountain-pen-friendly paper|Lay-flat binding|Numbered pages'],
    ['Paper Trail Spiral Notebooks (Pack of 4)', 'Paper Trail', 'notebook', 349, 480, 'notebook,stationery,spiral,student', 'Size=B5;Pages=160 each;Paper=70 GSM;Ruling=Single line', 'Pack of four|Perforated pages|Durable covers'],
    ['Inkwell Leather Travel Journal', 'Inkwell', 'notebook', 1199, 1699, 'journal,leather,stationery,gift', 'Size=Travellers;Pages=3 refills;Cover=Handmade leather;Closure=Elastic cord', 'Refillable leather cover|Ages beautifully|Gift-ready'],
    ['Inkwell Classic Fountain Pen', 'Inkwell', 'pen', 1499, 1999, 'pen,fountain-pen,stationery,gift', 'Nib=Steel medium;Filling=Converter and cartridge;Body=Brass;Finish=Matte black', 'Smooth steel nib|Converter included|Weighted brass body'],
    ['Inkwell Gold Nib Fountain Pen', 'Inkwell', 'pen', 4999, 6499, 'pen,fountain-pen,gold-nib,premium', 'Nib=14k gold fine;Filling=Piston;Body=Resin;Finish=Gold trim', '14k gold nib|Piston filler|Presentation box'],
    ['Paper Trail Fountain Pen Starter Set', 'Paper Trail', 'pen', 699, 999, 'pen,fountain-pen,starter,set', 'Includes=2 pens, 10 cartridges;Nib=Fine and medium;Body=Plastic;Ink=Blue', 'Two nib sizes|Ten ink cartridges|Great first fountain pen'],
    ['The Monsoon Ledger (Paperback)', 'Kahani Press', 'book', 399, 499, 'book,fiction,novel,paperback', 'Format=Paperback;Pages=352;Language=English;Genre=Literary fiction', 'A family saga across three monsoons|Book-club favourite|Deckle-edge pages'],
    ['Code of the Western Ghats (Hardcover)', 'Kahani Press', 'book', 699, 899, 'book,thriller,hardcover,fiction', 'Format=Hardcover;Pages=416;Language=English;Genre=Thriller', 'A tech thriller set in the Western Ghats|Fast-paced|Hardcover edition'],
    ['Small Kitchens, Big Flavours (Cookbook)', 'Kahani Press', 'book', 549, 699, 'book,cookbook,recipes,indian-food', 'Format=Paperback;Pages=240;Language=English;Recipes=120', '120 regional Indian recipes|Weeknight-friendly|Full-colour photography'],
  ],
};

export interface ProductSeed {
  name: string;
  brand: string;
  category: string;
  price: number;
  mrp: number;
  tags: string[];
  attributes: Record<string, string>;
  highlights: string[];
  description: string;
  images: { url: string; alt: string; credit: string; creditUrl: string }[];
}

export function buildProducts(): ProductSeed[] {
  const cursor: Partial<Record<ImageType, number>> = {};
  const pick = (type: ImageType, name: string) => {
    const pool = images[type];
    const start = cursor[type] ?? 0;
    cursor[type] = start + 1;
    return Array.from({ length: Math.min(2, pool.length) }, (_, k) => {
      const img = pool[(start + k) % pool.length]!;
      return { url: img.url, alt: name, credit: img.credit, creditUrl: img.creditUrl };
    });
  };
  const out: ProductSeed[] = [];
  for (const cat of CATEGORIES) {
    for (const [name, brand, type, price, mrp, tags, attrs, hl] of ROWS[cat.slug] ?? []) {
      const highlights = hl.split('|');
      out.push({
        name,
        brand,
        category: cat.slug,
        price,
        mrp,
        tags: tags.split(','),
        attributes: Object.fromEntries(attrs.split(';').map((kv) => kv.split('=') as [string, string])),
        highlights,
        description: `${name} from ${brand}. ${highlights.join('. ')}. ${cat.description} Free delivery on orders above ₹999.`,
        images: pick(type, name),
      });
    }
  }
  return out;
}

export function categoryImage(type: ImageType, name: string) {
  const img = images[type][0]!;
  return { url: img.url, alt: name, credit: img.credit, creditUrl: img.creditUrl };
}
