"use strict";

window.ductThemeConfig = __THEME_CONFIG__;

const THEME_PREVIEWS = {
  classic: `<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="简洁主题预览">
    <rect width="400" height="240" fill="#f4f4f6"/>
    <rect x="24" y="18" width="18" height="18" rx="5" fill="#1b1c1f"/>
    <path d="M28 23h4a3 3 0 0 1 3 3v3a3 3 0 0 0 3 3" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>
    <rect x="48" y="21" width="34" height="5" rx="2" fill="#1b1c1f"/>
    <rect x="48" y="29" width="24" height="3" rx="1.5" fill="#a1a3ab"/>
    <rect x="262" y="18" width="52" height="18" rx="9" fill="#fff" stroke="#e2e3e8"/>
    <rect x="264" y="20" width="24" height="14" rx="7" fill="rgba(37,99,235,.12)"/>
    <rect x="322" y="18" width="54" height="18" rx="9" fill="#fff" stroke="#e2e3e8"/>
    <circle cx="331" cy="27" r="2.5" fill="#15803d"/>
    <rect x="338" y="25" width="28" height="4" rx="2" fill="#72747c"/>
    <rect x="24" y="48" width="128" height="20" rx="6" fill="#ececf0" stroke="#e2e3e8"/>
    <rect x="27" y="51" width="38" height="14" rx="4" fill="#fff"/>
    <rect x="72" y="56" width="18" height="3.5" rx="1.5" fill="#8b8d95"/>
    <rect x="102" y="56" width="24" height="3.5" rx="1.5" fill="#8b8d95"/>
    <rect x="24" y="80" width="82" height="36" rx="7" fill="#fff" stroke="#e4e5ea"/>
    <rect x="32" y="88" width="26" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="32" y="98" width="38" height="7" rx="2" fill="#1b1c1f"/>
    <rect x="114" y="80" width="82" height="36" rx="7" fill="#fff" stroke="#e4e5ea"/>
    <rect x="122" y="88" width="26" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="122" y="98" width="34" height="7" rx="2" fill="#1b1c1f"/>
    <rect x="204" y="80" width="82" height="36" rx="7" fill="#fff" stroke="#e4e5ea"/>
    <rect x="212" y="88" width="26" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="212" y="98" width="22" height="7" rx="2" fill="#1b1c1f"/>
    <rect x="294" y="80" width="82" height="36" rx="7" fill="#fff" stroke="#e4e5ea"/>
    <rect x="302" y="88" width="26" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="302" y="98" width="20" height="7" rx="2" fill="#1b1c1f"/>
    <rect x="24" y="124" width="172" height="48" rx="8" fill="#fff" stroke="#e4e5ea"/>
    <rect x="34" y="134" width="36" height="4.5" rx="2" fill="#1b1c1f"/>
    <circle cx="52" cy="154" r="3" fill="#2563eb"/>
    <circle cx="110" cy="154" r="3" fill="#2563eb"/>
    <circle cx="168" cy="154" r="3" fill="#2563eb"/>
    <path d="M55 154h52M113 154h52" stroke="#2563eb" stroke-width="1.2"/>
    <rect x="204" y="124" width="172" height="48" rx="8" fill="#fff" stroke="#e4e5ea"/>
    <rect x="214" y="134" width="40" height="4.5" rx="2" fill="#1b1c1f"/>
    <rect x="214" y="148" width="70" height="3.5" rx="1.5" fill="#c3c5cc"/>
    <rect x="214" y="157" width="92" height="3.5" rx="1.5" fill="#c3c5cc"/>
    <rect x="24" y="180" width="352" height="44" rx="8" fill="#fff" stroke="#e4e5ea"/>
    <path d="M24 202h352" stroke="#ececf0"/>
    <rect x="36" y="190" width="32" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="322" y="190" width="42" height="3.5" rx="1.5" fill="#1b1c1f"/>
    <rect x="36" y="210" width="32" height="3.5" rx="1.5" fill="#9a9ca4"/>
    <rect x="322" y="210" width="42" height="3.5" rx="1.5" fill="#1b1c1f"/>
  </svg>`,
  paper: `<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="纸面主题预览">
    <defs>
      <pattern id="paperDots" width="4" height="4" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".7" fill="#2b2926" opacity=".55"/>
      </pattern>
    </defs>
    <rect width="400" height="240" fill="#f1ece1"/>
    <g fill="#2b2926" opacity=".16">
      <ellipse cx="80" cy="42" rx="46" ry="12"/>
      <ellipse cx="150" cy="74" rx="54" ry="10"/>
    </g>
    <circle cx="395" cy="225" r="118" fill="url(#paperDots)"/>
    <circle cx="395" cy="225" r="118" fill="none" stroke="#2b2926" stroke-width=".8" stroke-dasharray="2 3"/>
    <rect x="24" y="16" width="26" height="6" fill="#2b2926"/>
    <rect x="54" y="14" width="22" height="10" fill="#a32622"/>
    <rect x="130" y="17" width="20" height="4" fill="#2b2926"/>
    <rect x="160" y="17" width="26" height="4" fill="#8f897e"/>
    <rect x="196" y="17" width="32" height="4" fill="#8f897e"/>
    <circle cx="352" cy="19" r="2.5" fill="#002fa7"/>
    <rect x="360" y="17" width="18" height="4" fill="#8f897e"/>
    <text x="22" y="138" font-family="Didot, 'Bodoni 72', Georgia, serif" font-size="66" letter-spacing="-2" fill="#2b2926">DUCT</text>
    <text x="22" y="192" font-family="Didot, 'Bodoni 72', Georgia, serif" font-size="68" font-style="italic" font-weight="700" fill="#002fa7">RULES.</text>
    <rect x="26" y="208" width="4" height="4" fill="#002fa7"/>
    <rect x="34" y="209" width="28" height="3" fill="#2b2926" opacity=".65"/>
    <rect x="72" y="208" width="4" height="4" fill="#002fa7"/>
    <rect x="80" y="209" width="28" height="3" fill="#2b2926" opacity=".65"/>
    <rect x="118" y="208" width="4" height="4" fill="#002fa7"/>
    <rect x="126" y="209" width="22" height="3" fill="#2b2926" opacity=".65"/>
    <rect x="258" y="128" width="118" height="96" fill="rgba(241,236,225,.92)"/>
    <rect x="266" y="136" width="40" height="3.5" fill="#8f897e"/>
    <rect x="340" y="136" width="28" height="3.5" fill="#002fa7"/>
    <path d="M266 145h102" stroke="#2b2926" stroke-opacity=".18"/>
    <rect x="266" y="153" width="26" height="3.5" fill="#2b2926" opacity=".6"/>
    <rect x="332" y="153" width="36" height="3.5" fill="#2b2926"/>
    <path d="M266 162h102" stroke="#2b2926" stroke-opacity=".14"/>
    <rect x="266" y="170" width="26" height="3.5" fill="#2b2926" opacity=".6"/>
    <rect x="332" y="170" width="36" height="3.5" fill="#2b2926"/>
    <path d="M266 179h102" stroke="#2b2926" stroke-opacity=".14"/>
    <rect x="266" y="194" width="48" height="3" fill="#8f897e"/>
    <rect x="330" y="194" width="38" height="3" fill="#002fa7"/>
  </svg>`,
  cobalt: `<svg viewBox="0 0 400 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="钴蓝主题预览">
    <defs>
      <pattern id="cobaltGrain" width="6" height="6" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="2" r=".45" fill="#1843a8" opacity=".16"/>
        <circle cx="4.5" cy="5" r=".35" fill="#1843a8" opacity=".12"/>
      </pattern>
    </defs>
    <rect width="400" height="240" fill="#f4f3ee"/>
    <rect width="400" height="240" fill="url(#cobaltGrain)"/>
    <rect x="24" y="14" width="26" height="6" fill="#1843a8"/>
    <rect x="55" y="12" width="28" height="11" fill="none" stroke="#1843a8" stroke-width="1.2"/>
    <rect x="170" y="15" width="18" height="4" fill="#1843a8"/>
    <rect x="198" y="15" width="26" height="4" fill="#1843a8" opacity=".45"/>
    <rect x="234" y="15" width="30" height="4" fill="#1843a8" opacity=".45"/>
    <rect x="326" y="11" width="50" height="13" fill="none" stroke="#1843a8" stroke-width="1.2"/>
    <circle cx="333" cy="17.5" r="2" fill="#1843a8"/>
    <rect x="339" y="16" width="30" height="3" fill="#1843a8"/>
    <text x="22" y="68" font-family="Georgia, 'Times New Roman', serif" font-size="48" font-weight="900" letter-spacing="-1" fill="#2a2f3a">DUCT</text>
    <text x="144" y="68" font-family="Georgia, 'Times New Roman', serif" font-size="48" font-weight="900" letter-spacing="-1" fill="#c63e2d">RULES</text>
    <rect x="24" y="78" width="138" height="4" fill="#1843a8"/>
    <rect x="24" y="87" width="34" height="1.5" fill="#1843a8"/>
    <rect x="264" y="79" width="112" height="4" fill="#1843a8" opacity=".7"/>
    <g transform="rotate(-6 80 230)">
      <rect x="28" y="118" width="98" height="124" fill="#f8f7f2" stroke="#1843a8" stroke-opacity=".35"/>
      <rect x="36" y="128" width="52" height="4" fill="#1843a8"/>
      <path d="M36 138h82" stroke="#1843a8" stroke-width="1.2"/>
      <path d="M36 152h82M36 166h82M36 180h82M36 194h82" stroke="#1843a8" stroke-opacity=".2" stroke-dasharray="2 2"/>
      <rect x="36" y="147" width="22" height="3" fill="#1843a8" opacity=".6"/>
      <rect x="74" y="147" width="30" height="3" fill="#1843a8"/>
      <rect x="36" y="161" width="22" height="3" fill="#1843a8" opacity=".6"/>
      <rect x="74" y="161" width="30" height="3" fill="#1843a8"/>
      <rect x="36" y="175" width="22" height="3" fill="#1843a8" opacity=".6"/>
      <rect x="74" y="175" width="30" height="3" fill="#1843a8"/>
    </g>
    <g transform="rotate(-1.8 150 230)">
      <rect x="114" y="112" width="98" height="132" fill="#f8f7f2" stroke="#1843a8" stroke-opacity=".35"/>
      <rect x="122" y="122" width="48" height="4" fill="#1843a8"/>
      <path d="M122 132h82" stroke="#1843a8" stroke-width="1.2"/>
      <rect x="122" y="138" width="82" height="18" fill="none" stroke="#1843a8"/>
      <path d="M149 138v18M176 138v18" stroke="#1843a8" stroke-opacity=".3"/>
      <rect x="122" y="162" width="82" height="74" fill="none" stroke="#1843a8"/>
      <rect x="127" y="218" width="5" height="18" fill="#1843a8"/>
      <rect x="136" y="206" width="5" height="30" fill="#1843a8" opacity=".6"/>
      <rect x="145" y="196" width="5" height="40" fill="#1843a8"/>
      <rect x="154" y="212" width="5" height="24" fill="#1843a8" opacity=".6"/>
      <rect x="163" y="186" width="5" height="50" fill="#1843a8"/>
      <rect x="172" y="200" width="5" height="36" fill="#1843a8" opacity=".6"/>
      <rect x="181" y="192" width="5" height="44" fill="#1843a8"/>
      <rect x="190" y="210" width="5" height="26" fill="#1843a8" opacity=".6"/>
    </g>
    <g transform="rotate(2.4 220 230)">
      <rect x="200" y="114" width="98" height="130" fill="#f8f7f2" stroke="#1843a8" stroke-opacity=".35"/>
      <rect x="208" y="124" width="48" height="4" fill="#1843a8"/>
      <path d="M208 134h82" stroke="#1843a8" stroke-width="1.2"/>
      <path d="M226 144c-6 24 10 40 0 66M226 172l32-18M226 172l32 18M226 172l30 40" fill="none" stroke="#1843a8" stroke-width="1"/>
      <circle cx="226" cy="144" r="3" fill="#1843a8"/>
      <circle cx="226" cy="172" r="3.5" fill="#1843a8"/>
      <circle cx="226" cy="208" r="3" fill="#1843a8"/>
      <circle cx="258" cy="154" r="2.2" fill="#1843a8"/>
      <circle cx="258" cy="190" r="2.2" fill="#1843a8"/>
      <circle cx="256" cy="212" r="2.2" fill="#1843a8"/>
    </g>
    <g transform="rotate(5.8 290 230)">
      <rect x="286" y="118" width="98" height="124" fill="#f8f7f2" stroke="#1843a8" stroke-opacity=".35"/>
      <rect x="294" y="128" width="48" height="4" fill="#1843a8"/>
      <path d="M294 138h82" stroke="#1843a8" stroke-width="1.2"/>
      <path d="M294 152h82M294 166h82" stroke="#1843a8" stroke-opacity=".2"/>
      <rect x="294" y="176" width="82" height="28" fill="none" stroke="#1843a8" stroke-opacity=".5" stroke-dasharray="3 2"/>
      <rect x="294" y="214" width="30" height="14" fill="none" stroke="#1843a8" stroke-width="1.2"/>
    </g>
  </svg>`,
};

function themeLocation(themeId) {
  return `/?theme=${encodeURIComponent(themeId)}${location.hash}`;
}

function availableTheme(themeId) {
  return window.ductThemeConfig.themes.some(theme => theme.id === themeId);
}

(() => {
  const requested = new URLSearchParams(location.search).get("theme");
  let saved = null;
  try { saved = localStorage.getItem("duct-theme"); } catch { /* 隐私模式下仅不持久化 */ }
  const current = window.ductThemeConfig.current;
  const selected = availableTheme(requested) ? requested : availableTheme(saved) ? saved : current;
  try { localStorage.setItem("duct-theme", selected); } catch { /* 隐私模式下仅不持久化 */ }
  if (selected !== current) location.replace(themeLocation(selected));
})();

function mountThemeGallery(container) {
  const current = window.ductThemeConfig.current;
  const cards = window.ductThemeConfig.themes.map(theme => {
    const card = document.createElement("article");
    card.className = `theme-card${theme.id === current ? " current" : ""}`;
    const preview = document.createElement("div");
    preview.className = "theme-preview";
    preview.innerHTML = THEME_PREVIEWS[theme.id] || "";
    const body = document.createElement("div");
    body.className = "theme-card-body";
    const title = document.createElement("h2");
    title.className = "theme-card-title";
    title.textContent = theme.label;
    const description = document.createElement("p");
    description.className = "theme-card-desc";
    description.textContent = theme.description;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `button${theme.id === current ? " primary" : ""}`;
    button.textContent = theme.id === current ? "当前主题" : `切换到${theme.label}`;
    button.disabled = theme.id === current;
    button.addEventListener("click", () => {
      try { localStorage.setItem("duct-theme", theme.id); } catch { /* 隐私模式下仅不持久化 */ }
      location.assign(themeLocation(theme.id));
    });
    body.append(title, description, button);
    card.append(preview, body);
    return card;
  });
  container.replaceChildren(...cards);
}
