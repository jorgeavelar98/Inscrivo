/**
 * Bilingual content dictionary (English + Spanish).
 *
 * This is the single source of truth for EVERY user-facing string on the site —
 * nav, hero, features, pricing, FAQ, footer, buttons, form labels and image alt text.
 * Components must read copy from here via `useTranslation()`; never hardcode text.
 *
 * The English object (`en`) defines the canonical shape; `es` must match it exactly,
 * which TypeScript enforces via the `Translation` type below.
 *
 * Spanish is neutral Latin American Spanish written for business owners — natural,
 * warm and plain-spoken, not a literal machine translation.
 */

export const locales = ["en", "es"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

interface NavLink {
  label: string;
  href: string;
}

interface Card {
  title: string;
  body: string;
}

interface Step {
  number: string;
  title: string;
  body: string;
}

interface Feature {
  title: string;
  body: string;
  /** Descriptive alt text for the accompanying placeholder image. */
  imageAlt: string;
}

/** One plan card. Its prices are read from Stripe (src/lib/billing/catalog.ts), never typed here. */
interface PricingPlan {
  /** The plan whose Stripe prices the card shows */
  plan: "basic" | "standard" | "pro";
  name: string;
  tagline: string;
  /** Shown above the list: "What's included", or "Everything in Basic, plus:" */
  includedHeading: string;
  included: string[];
  /** The plan most businesses pick, shown with the popular label */
  popular?: boolean;
}

interface FaqItem {
  question: string;
  /** May name prices ({basicSetup}, {basicMonthly}, …, from Stripe); then `answerWithoutPrices` is shown when they can't be read */
  answer: string;
  answerWithoutPrices?: string;
}

interface Translation {
  meta: {
    title: string;
    description: string;
    ogImageAlt: string;
  };
  nav: {
    links: NavLink[];
    cta: string;
    toggleAria: string;
  };
  hero: {
    eyebrow: string;
    title: string;
    subtitle: string;
    ctaPrimary: string;
    ctaSecondary: string;
    imageAlt: string;
  };
  valueProps: {
    heading: string;
    subheading: string;
    cards: Card[];
  };
  howItWorks: {
    heading: string;
    subheading: string;
    steps: Step[];
  };
  features: {
    heading: string;
    subheading: string;
    items: Feature[];
  };
  pricing: {
    heading: string;
    subheading: string;
    setupLabel: string;
    monthlyLabel: string;
    popularLabel: string;
    /** In place of a plan's price when Stripe's can't be read */
    askLabel: string;
    /** Under the monthly price of a plan without a setup fee */
    noSetupLabel: string;
    plans: PricingPlan[];
    cta: string;
    fineprint: string;
  };
  faq: {
    heading: string;
    subheading: string;
    items: FaqItem[];
  };
  contact: {
    heading: string;
    subheading: string;
    nameLabel: string;
    namePlaceholder: string;
    emailLabel: string;
    emailPlaceholder: string;
    businessLabel: string;
    businessPlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    messageLabel: string;
    messagePlaceholder: string;
    submit: string;
    orReachUs: string;
    emailValue: string;
    phoneValue: string;
    successMessage: string;
  };
  founder: {
    eyebrow: string;
    heading: string;
    body1: string;
    body2: string;
    body3: string;
    signature: string;
    imageAlt: string;
  };
  footer: {
    tagline: string;
    copyright: string;
    links: NavLink[];
  };
  /** preordy.com's page: Preordy became part of the platform */
  preordyMoved: {
    title: string;
    body: string;
    customersHeading: string;
    customersBody: string;
    ownersHeading: string;
    ownersBody: string;
    ownersCta: string;
    visitCta: string;
  };
}

const en: Translation = {
  meta: {
    title: "Inscrivo — Professional websites for businesses, fully managed",
    description:
      "Inscrivo designs and hosts a beautiful, mobile-friendly website for your business — and gives you a simple dashboard to update your content, hours, and photos yourself, anytime.",
    ogImageAlt: "Inscrivo — a professional business website shown on a phone",
  },
  nav: {
    links: [
      { label: "Benefits", href: "#benefits" },
      { label: "How it works", href: "#how-it-works" },
      { label: "Features", href: "#features" },
      { label: "Pricing", href: "#pricing" },
      { label: "FAQ", href: "#faq" },
      { label: "About", href: "#about" },
    ],
    cta: "Get started",
    toggleAria: "Switch language",
  },
  hero: {
    eyebrow: "Websites for businesses",
    title: "Focus on your business. We'll handle your website.",
    subtitle:
      "We build it, host it, and make updates within 48 hours whenever you need them — no software, no developers, no stress.",
    ctaPrimary: "Get started",
    ctaSecondary: "See how it works",
    imageAlt:
      "A business website shown on a phone, with photos, hours, and a call button",
  },
  valueProps: {
    heading: "Everything your business needs online",
    subheading: "Built for busy owners, not web developers.",
    cards: [
      {
        title: "We handle updates for you",
        body: "Request any change — new photos, updated hours, a price tweak — and we'll make it live within 48 hours. No software to learn, no developer to hire.",
      },
      {
        title: "Live in days, not months",
        body: "We design and build your site for you. Most businesses are online and taking attention within a week.",
      },
      {
        title: "Looks great on mobile",
        body: "Your customers find you on their phones. Your site is fast and beautiful on every screen, automatically.",
      },
      {
        title: "Everything in one place",
        body: "Menu, photo gallery, hours, directions, click-to-call, and links to your ordering and reservation tools — all on one polished site.",
      },
    ],
  },
  howItWorks: {
    heading: "How it works",
    subheading: "Three simple steps. We do the heavy lifting.",
    steps: [
      {
        number: "1",
        title: "We build it",
        body: "Tell us about your business and send us your content and photos. We design a professional site tailored to your brand.",
      },
      {
        number: "2",
        title: "You review & we launch",
        body: "Preview your site, request any changes, and approve it. We connect your domain and take it live.",
      },
      {
        number: "3",
        title: "Stay current — your way",
        body: "Need a change? Just ask us and it's live within 48 hours. Or log in to your dashboard and do it yourself in seconds. No code, no developer, no waiting.",
      },
    ],
  },
  features: {
    heading: "A great site — plus a dashboard you'll actually use",
    subheading:
      "Your customers get a fast, beautiful website. You get simple controls to keep it current.",
    items: [
      {
        title: "Your own owner dashboard",
        body: "Update your content, hours, photos, and text yourself — no code, no redeploys. Log in with a secure magic link sent to your email; there's no password to remember.",
        imageAlt:
          "The Inscrivo owner dashboard, showing content and hours editing screens",
      },
      {
        title: "A polished site your customers love",
        body: "Home, menu, photo gallery, hours, location, and contact — with click-to-call, directions, and direct links to your online ordering and reservations.",
        imageAlt:
          "A sample business website built by Inscrivo, shown on a laptop and a phone",
      },
    ],
  },
  pricing: {
    heading: "Simple, honest pricing",
    subheading: "Pick the plan that fits your business. No surprises.",
    setupLabel: "one-time setup",
    monthlyLabel: "/ month",
    popularLabel: "Most popular",
    askLabel: "Ask us for pricing",
    noSetupLabel: "No setup fee",
    plans: [
      {
        plan: "basic",
        name: "Basic",
        tagline: "A professional website, hosted and kept up to date for you.",
        includedHeading: "What's included",
        included: [
          "Custom-designed website (home, menu, gallery, hours, location, contact)",
          "Unlimited update requests — we make the changes for you within 48 hours",
          "Owner dashboard — update content, hours, photos, and text yourself, anytime",
          "Mobile-optimized and fast",
          "Click-to-call, directions, and ordering / reservation links",
          "Custom domain support",
          "Page-view analytics",
          "Ongoing hosting and support",
        ],
      },
      {
        plan: "standard",
        name: "Standard",
        tagline: "Your website, plus online booking and preorders.",
        includedHeading: "Everything in Basic, plus:",
        included: [
          "Online booking for your services",
          "Preorders for pickup",
          "Card deposits, paid straight to your own Stripe account",
          "Confirmation and reminder emails, sent automatically",
          "Customers can reschedule or cancel on their own",
          "Bookings in your phone's calendar",
        ],
        popular: true,
      },
      {
        plan: "pro",
        name: "Pro",
        tagline: "For businesses that want us one step away.",
        includedHeading: "Everything in Standard, plus:",
        included: [
          "Priority support — same-day replies, first in line for changes",
          "Custom features built for your business",
          "No \"Powered by\" badge on your site",
        ],
      },
    ],
    cta: "Get started",
    fineprint:
      "One-time setup, then billed monthly. No long-term contract. Need something different? Ask us about a custom plan.",
  },
  faq: {
    heading: "Questions, answered",
    subheading: "Everything you might be wondering before you start.",
    items: [
      {
        question: "Do I need to know anything technical?",
        answer:
          "Not at all. We build everything for you. When you want to make a change, your dashboard works like any phone app — tap, type, and save. If you can post a photo to social media, you can update your site.",
      },
      {
        question: "Can I make changes myself?",
        answer:
          "Yes — that's the whole point. Update your content, prices, hours, photos, and text whenever you want from your phone or computer, and changes go live in seconds. Unlimited updates are included in your monthly plan.",
      },
      {
        question: "What if I'd rather you make the changes?",
        answer:
          "Just ask — it's included. Send us what you need updated and we'll have it live on your site within 48 hours. New photos, revised hours, a price change, a menu addition — whatever it is. Unlike self-service tools like Wix or Squarespace, you never have to touch the site yourself if you don't want to.",
      },
      {
        question: "How long does it take?",
        answer:
          "Most businesses are live within a week of sending us their content and photos. We design it, you review it, and we launch — usually in days, not months.",
      },
      {
        question: "Can I use my own domain?",
        answer:
          "Absolutely. We support custom domains like yourbusiness.com. Already own one? We'll connect it. Need one? We'll help you get it set up.",
      },
      {
        question: "What if I need help?",
        answer:
          "Ongoing support is included. Email us anytime and a real person will help — whether it's a question about your dashboard or a change you'd rather we make for you.",
      },
      {
        question: "What does it cost?",
        answer:
          "Three plans. Basic is {basicSetup} to set up and {basicMonthly} a month for your website, hosting and unlimited content updates. Standard is {standardSetup} and {standardMonthly} a month and adds online booking, preorders and card deposits. Pro is {proSetup} and {proMonthly} a month and adds priority support and custom features. No per-change fees and no long-term contract. Need something in between? We'll put together a custom plan.",
        answerWithoutPrices:
          "Three plans, each a one-time setup and then a monthly fee. Basic covers your website, hosting and unlimited content updates. Standard adds online booking, preorders and card deposits. Pro adds priority support and custom features. No per-change fees and no long-term contract. Write to us below and we'll send you the current prices, or put together a custom plan.",
      },
    ],
  },
  contact: {
    heading: "Ready for a website that works as hard as you do?",
    subheading:
      "Tell us a little about your business and we'll get you started. Most owners are live within a week.",
    nameLabel: "Your name",
    namePlaceholder: "Maria Gonzalez",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    businessLabel: "Business name",
    businessPlaceholder: "Main Street Coffee Co.",
    phoneLabel: "Phone number (optional)",
    phonePlaceholder: "(555) 234-5678",
    messageLabel: "Anything you'd like us to know? (optional)",
    messagePlaceholder: "We're a local business looking to get online…",
    submit: "Get started",
    orReachUs: "Or reach us directly",
    emailValue: "info@inscrivo.com",
    // TODO: add a real phone number when available
    phoneValue: "",
    successMessage:
      "Thanks! We've received your details and will be in touch shortly.",
  },
  founder: {
    eyebrow: "Why I built this",
    heading: "Built by a founder who gets it",
    body1:
      "I'm Jorge — a Latino software engineer and the founder of Inscrivo. I built this because I kept seeing the same thing: talented business owners in our community working incredibly hard, nearly invisible online, because the tools out there were too complicated, too expensive, or just not designed with them in mind.",
    body2:
      "I studied computer science at Stanford and work as an engineer at Microsoft. I know what good technology looks like — and I believe it should work for everyone, not just people with a tech background.",
    body3:
      "Inscrivo is my answer to that gap. A real team that handles everything for you, honest pricing, and a website that works as hard as you do.",
    signature: "— Jorge, Founder of Inscrivo",
    imageAlt: "Jorge, founder of Inscrivo",
  },
  preordyMoved: {
    title: "Preordy is now Inscrivo",
    body: "Preordy has become part of Inscrivo. Businesses that took preorders with Preordy now run their website, preorders and bookings on Inscrivo.",
    customersHeading: "Ordering from a business?",
    customersBody: "Each business has its own website now, with its menu and pickup times. A link to a business's Preordy page takes you to its new site.",
    ownersHeading: "Run a business on Preordy?",
    ownersBody: "Your dashboard is now on Inscrivo. Sign in with your email to see your orders and menu.",
    ownersCta: "Go to my dashboard",
    visitCta: "See what Inscrivo does",
  },
  footer: {
    tagline: "Professional websites for businesses — designed, hosted, and yours to control.",
    copyright: "Inscrivo. All rights reserved.",
    links: [
      { label: "Benefits", href: "#benefits" },
      { label: "Pricing", href: "#pricing" },
      { label: "FAQ", href: "#faq" },
      { label: "Get started", href: "#contact" },
    ],
  },
};

const es: Translation = {
  meta: {
    title: "Inscrivo — Sitios web profesionales para negocios, todo administrado",
    description:
      "Inscrivo diseña y aloja un sitio web atractivo y optimizado para celulares para tu negocio, y te da un panel sencillo para actualizar tu contenido, horarios y fotos cuando quieras.",
    ogImageAlt: "Inscrivo — un sitio web profesional para negocio visto en un celular",
  },
  nav: {
    links: [
      { label: "Beneficios", href: "#benefits" },
      { label: "Cómo funciona", href: "#how-it-works" },
      { label: "Características", href: "#features" },
      { label: "Precio", href: "#pricing" },
      { label: "Preguntas", href: "#faq" },
      { label: "Sobre mí", href: "#about" },
    ],
    cta: "Empezar",
    toggleAria: "Cambiar idioma",
  },
  hero: {
    eyebrow: "Sitios web para negocios",
    title: "Enfócate en tu negocio. Nosotros nos encargamos de tu sitio web.",
    subtitle:
      "Lo creamos, lo alojamos y hacemos las actualizaciones en 48 horas cuando las necesitas — sin software, sin programadores, sin complicaciones.",
    ctaPrimary: "Empezar",
    ctaSecondary: "Ver cómo funciona",
    imageAlt:
      "Un sitio web de negocio visto en un celular, con fotos, horarios y un botón para llamar",
  },
  valueProps: {
    heading: "Todo lo que tu negocio necesita en línea",
    subheading: "Hecho para dueños ocupados, no para programadores.",
    cards: [
      {
        title: "Hacemos las actualizaciones por ti",
        body: "Pide cualquier cambio — fotos nuevas, horarios actualizados, un ajuste de precios — y lo publicamos en 48 horas. Sin software que aprender, sin programadores que contratar.",
      },
      {
        title: "En línea en días, no en meses",
        body: "Nosotros diseñamos y creamos tu sitio. La mayoría de los negocios están en línea y atrayendo clientes en menos de una semana.",
      },
      {
        title: "Se ve increíble en el celular",
        body: "Tus clientes te buscan desde el celular. Tu sitio se ve rápido y hermoso en cualquier pantalla, de forma automática.",
      },
      {
        title: "Todo en un solo lugar",
        body: "Menú, galería de fotos, horarios, cómo llegar, botón para llamar y enlaces a tus plataformas de pedidos y reservaciones, todo en un sitio bien hecho.",
      },
    ],
  },
  howItWorks: {
    heading: "Cómo funciona",
    subheading: "Tres pasos sencillos. Nosotros hacemos el trabajo pesado.",
    steps: [
      {
        number: "1",
        title: "Lo creamos",
        body: "Cuéntanos sobre tu negocio y mándanos tu contenido y tus fotos. Diseñamos un sitio profesional a la medida de tu marca.",
      },
      {
        number: "2",
        title: "Lo revisas y lo lanzamos",
        body: "Mira una vista previa de tu sitio, pide los cambios que quieras y apruébalo. Conectamos tu dominio y lo publicamos.",
      },
      {
        number: "3",
        title: "Mantente al día, a tu manera",
        body: "¿Necesitas un cambio? Pídenos y lo publicamos en 48 horas. O entra a tu panel y hazlo tú mismo en segundos. Sin código, sin esperas.",
      },
    ],
  },
  features: {
    heading: "Un gran sitio, más un panel que de verdad vas a usar",
    subheading:
      "Tus clientes obtienen un sitio rápido y atractivo. Tú obtienes controles sencillos para mantenerlo al día.",
    items: [
      {
        title: "Tu propio panel de dueño",
        body: "Actualiza tú mismo tu contenido, horarios, fotos y textos: sin código y sin esperas. Entra con un enlace mágico seguro que llega a tu correo; no hay contraseña que recordar.",
        imageAlt:
          "El panel de dueño de Inscrivo, mostrando las pantallas para editar el contenido y los horarios",
      },
      {
        title: "Un sitio pulido que tus clientes adoran",
        body: "Inicio, menú, galería de fotos, horarios, ubicación y contacto, con botón para llamar, cómo llegar y enlaces directos a tus pedidos y reservaciones en línea.",
        imageAlt:
          "Un sitio de negocio de ejemplo hecho por Inscrivo, visto en una laptop y un celular",
      },
    ],
  },
  pricing: {
    heading: "Precio sencillo y honesto",
    subheading: "Elige el plan que le queda a tu negocio. Sin sorpresas.",
    setupLabel: "pago único de instalación",
    monthlyLabel: "/ mes",
    popularLabel: "El más elegido",
    askLabel: "Pregúntanos el precio",
    noSetupLabel: "Sin costo de instalación",
    plans: [
      {
        plan: "basic",
        name: "Básico",
        tagline: "Un sitio web profesional, alojado y al día, sin que tengas que hacer nada.",
        includedHeading: "Qué incluye",
        included: [
          "Sitio web con diseño personalizado (inicio, menú, galería, horarios, ubicación, contacto)",
          "Solicitudes de actualización ilimitadas — hacemos los cambios por ti en 48 horas",
          "Panel de dueño: actualiza tú mismo el contenido, horarios, fotos y textos cuando quieras",
          "Optimizado para celular y muy rápido",
          "Botón para llamar, cómo llegar y enlaces de pedidos / reservaciones",
          "Compatible con dominio propio",
          "Estadísticas de visitas",
          "Alojamiento y soporte continuos",
        ],
      },
      {
        plan: "standard",
        name: "Estándar",
        tagline: "Tu sitio web, más reservas y pedidos anticipados en línea.",
        includedHeading: "Todo lo del Básico, más:",
        included: [
          "Reservas en línea para tus servicios",
          "Pedidos anticipados para recoger",
          "Depósitos con tarjeta, directo a tu propia cuenta de Stripe",
          "Correos de confirmación y recordatorio, enviados automáticamente",
          "Tus clientes pueden cambiar o cancelar su cita por su cuenta",
          "Tus reservas en el calendario de tu celular",
        ],
        popular: true,
      },
      {
        plan: "pro",
        name: "Pro",
        tagline: "Para negocios que nos quieren a un mensaje de distancia.",
        includedHeading: "Todo lo del Estándar, más:",
        included: [
          "Soporte prioritario: respuesta el mismo día y primeros en la fila para cambios",
          "Funciones a la medida de tu negocio",
          "Sin la insignia \"Powered by\" en tu sitio",
        ],
      },
    ],
    cta: "Empezar",
    fineprint:
      "Instalación de un solo pago y después un cobro mensual. Sin contrato a largo plazo. ¿Necesitas algo distinto? Pregúntanos por un plan a la medida.",
  },
  faq: {
    heading: "Resolvemos tus dudas",
    subheading: "Todo lo que quizás te preguntas antes de empezar.",
    items: [
      {
        question: "¿Necesito saber algo técnico?",
        answer:
          "Para nada. Nosotros construimos todo por ti. Cuando quieras hacer un cambio, tu panel funciona como cualquier aplicación del celular: tocas, escribes y guardas. Si sabes subir una foto a tus redes sociales, sabes actualizar tu sitio.",
      },
      {
        question: "¿Puedo hacer cambios yo mismo?",
        answer:
          "Sí, esa es justamente la idea. Actualiza tu contenido, precios, horarios, fotos y textos cuando quieras desde tu celular o computadora, y los cambios se publican en segundos. Las actualizaciones ilimitadas están incluidas en tu plan mensual.",
      },
      {
        question: "¿Y si prefiero que ustedes hagan los cambios?",
        answer:
          "Con gusto, está incluido. Dinos qué necesitas actualizar y lo publicamos en 48 horas: fotos nuevas, horarios, precios o cualquier otra cosa. A diferencia de herramientas como Wix o Squarespace, no tienes que tocar el sitio tú mismo si no quieres.",
      },
      {
        question: "¿Cuánto tiempo toma?",
        answer:
          "La mayoría de los negocios están en línea menos de una semana después de mandarnos su contenido y sus fotos. Lo diseñamos, tú lo revisas y lo lanzamos: normalmente en días, no en meses.",
      },
      {
        question: "¿Puedo usar mi propio dominio?",
        answer:
          "Por supuesto. Trabajamos con dominios propios como tunegocio.com. ¿Ya tienes uno? Lo conectamos. ¿Necesitas uno? Te ayudamos a conseguirlo y configurarlo.",
      },
      {
        question: "¿Y si necesito ayuda?",
        answer:
          "El soporte continuo está incluido. Escríbenos cuando quieras y una persona real te ayudará, ya sea con una duda sobre tu panel o con un cambio que prefieras que hagamos por ti.",
      },
      {
        question: "¿Cuánto cuesta?",
        answer:
          "Tres planes. El Básico cuesta {basicSetup} de instalación y {basicMonthly} al mes por tu sitio web, alojamiento y actualizaciones de contenido ilimitadas. El Estándar cuesta {standardSetup} y {standardMonthly} al mes y suma reservas en línea, pedidos anticipados y depósitos con tarjeta. El Pro cuesta {proSetup} y {proMonthly} al mes y suma soporte prioritario y funciones a la medida. Sin cobros por cada cambio y sin contrato a largo plazo. ¿Necesitas algo intermedio? Armamos un plan a la medida.",
        answerWithoutPrices:
          "Tres planes, cada uno con un pago único de instalación y luego una cuota mensual. El Básico cubre tu sitio web, alojamiento y actualizaciones de contenido ilimitadas. El Estándar suma reservas en línea, pedidos anticipados y depósitos con tarjeta. El Pro suma soporte prioritario y funciones a la medida. Sin cobros por cada cambio y sin contrato a largo plazo. Escríbenos abajo y te mandamos los precios actuales, o armamos un plan a la medida.",
      },
    ],
  },
  contact: {
    heading: "¿Listo para un sitio web que trabaje tan duro como tú?",
    subheading:
      "Cuéntanos un poco sobre tu negocio y te ayudamos a empezar. La mayoría de los dueños están en línea en menos de una semana.",
    nameLabel: "Tu nombre",
    namePlaceholder: "María González",
    emailLabel: "Correo electrónico",
    emailPlaceholder: "tu@ejemplo.com",
    businessLabel: "Nombre del negocio",
    businessPlaceholder: "Café Central",
    phoneLabel: "Teléfono (opcional)",
    phonePlaceholder: "(555) 234-5678",
    messageLabel: "¿Algo que quieras contarnos? (opcional)",
    messagePlaceholder: "Somos un negocio local que quiere estar en línea…",
    submit: "Empezar",
    orReachUs: "O contáctanos directamente",
    emailValue: "info@inscrivo.com",
    // TODO: add a real phone number when available
    phoneValue: "",
    successMessage:
      "¡Gracias! Recibimos tus datos y te contactaremos muy pronto.",
  },
  founder: {
    eyebrow: "Por qué lo creé",
    heading: "Creado por alguien que entiende lo que vives",
    body1:
      "Soy Jorge, ingeniero de software latino y fundador de Inscrivo. Lo creé porque seguía viendo lo mismo: dueños de negocios en nuestra comunidad que trabajan con todo, pero casi invisibles en línea, porque las herramientas disponibles son demasiado complicadas, demasiado caras o simplemente no fueron hechas pensando en ellos.",
    body2:
      "Estudié ciencias de la computación en Stanford y trabajo como ingeniero en Microsoft. Sé cómo se ve la buena tecnología, y creo que debe funcionar para todos, no solo para quienes tienen formación técnica.",
    body3:
      "Inscrivo es mi respuesta a esa brecha: un equipo real que se encarga de todo por ti, precios honestos y un sitio web que trabaja tan duro como tú.",
    signature: "— Jorge, Fundador de Inscrivo",
    imageAlt: "Jorge, fundador de Inscrivo",
  },
  preordyMoved: {
    title: "Preordy ahora es Inscrivo",
    body: "Preordy ahora forma parte de Inscrivo. Los negocios que recibían pedidos anticipados con Preordy ahora manejan su sitio web, sus pedidos y sus reservas en Inscrivo.",
    customersHeading: "¿Vas a hacer un pedido?",
    customersBody: "Cada negocio tiene ahora su propio sitio web, con su menú y sus horarios para recoger. Un enlace a la página de un negocio en Preordy te lleva a su nuevo sitio.",
    ownersHeading: "¿Tienes un negocio en Preordy?",
    ownersBody: "Tu panel ahora está en Inscrivo. Inicia sesión con tu correo para ver tus pedidos y tu menú.",
    ownersCta: "Ir a mi panel",
    visitCta: "Conoce Inscrivo",
  },
  footer: {
    tagline: "Sitios web profesionales para negocios: diseñados, alojados y bajo tu control.",
    copyright: "Inscrivo. Todos los derechos reservados.",
    links: [
      { label: "Beneficios", href: "#benefits" },
      { label: "Precio", href: "#pricing" },
      { label: "Preguntas", href: "#faq" },
      { label: "Empezar", href: "#contact" },
    ],
  },
};

export const translations: Record<Locale, Translation> = { en, es };

export type { Translation };
