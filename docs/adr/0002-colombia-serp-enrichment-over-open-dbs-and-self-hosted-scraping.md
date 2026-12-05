# Enriquecimiento web mediante APIs SERP con soporte Colombia sin Open*Facts ni scraping self-hosted

Para obtener título, presentación, foto y precio de mercado en COP de códigos EAN-13 (`770...`) y UPC, Surto usa una caché local seguida de APIs SERP programáticas con localización Colombia (`Serper.dev` como principal y `Tavily` como adaptador intercambiable), descartando OpenFoodFacts/OpenBeautyFacts/OpenProductsFacts, UPCitemdb y el stack self-hosted SearXNG + Firecrawl.

## Considered Options

- **Bases abiertas (Open\*Facts, UPCitemdb):** Descartadas porque Open\*Facts no devuelve precios en COP, bajó su límite oficial a 15 req/min/IP y tiene cobertura muy baja en medicamentos y papelería colombiana `770...`; UPCitemdb limita el tier gratuito a 100 req/día (6 req/min) enfocado en EE.UU./USD.
- **Stack self-hosted (SearXNG + Firecrawl + LLM):** Descartado porque SearXNG sufre bloqueos por CAPTCHA de Google (hasta 7 días en `suspended_times`) desde una IP local, y Firecrawl self-hosted agrega 5–6 contenedores de alto consumo de RAM sin incluir anti-bot (`fire-engine`) frente a Cloudflare en e-commerce colombianos.
- **APIs SERP programáticas con caché SQLite (elegida):** `Serper.dev` (`/shopping` + fallback `/search` con `gl=co, hl=es`) devuelve título, tienda, foto y precio COP estructurados sin raspar sitios protegidos por WAF, manteniendo el despliegue local en solo 2 contenedores.

## Consequences

- El enriquecimiento web requiere una API key externa (`SEARCH_API_KEY`) para el nivel de internet, aunque el sistema opera con fallback manual (`no_match`) si no se configura.
- Todo el acceso queda aislado detrás de `ProductLookupPort`, permitiendo cambiar de proveedor sin tocar el dominio de `order-intake`.
