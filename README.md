# ¿Dónde estacioné?

Aplicación web progresiva (PWA) pensada para guardar y compartir la ubicación de tus vehículos en **burbujas privadas** (familia, amigos, trabajo) con sincronización en tiempo real, caché offline para cocheras subterráneas y sin registro con email ni contraseña.

---

## Características principales

- **Sin registro tradicional:** cada dispositivo genera una sesión anónima eligiendo únicamente un alias visible.
- **Burbujas privadas con código de invitación:** creá una burbuja o unite mediante un código de 6 caracteres (o compartiendo el link directo `?join=CODIGO`).
- **Múltiples vehículos por burbuja:** seguí uno o varios autos/motos desde la barra rápida superior y marcadores diferenciados en el mapa.
- **Estacionamiento por GPS o tocando el mapa:** guardá la ubicación con un toque o elegí el punto manualmente si estás bajo techo.
- **Notas compartidas:** agregá referencias rápidas (por ejemplo, piso/cochera o intersección) visibles para toda la burbuja.
- **Navegación a pie:** enlace directo a Google Maps en modo peatonal hasta el vehículo.
- **Sincronización en tiempo real + caché offline:** cambios reflejados al instante vía Supabase Realtime y persistencia local (`localStorage`) para consultar la última ubicación sin señal.
- **Gestión de burbujas:** el creador puede editar nombre, límite máximo de miembros, agregar/quitar vehículos, quitar miembros o eliminar la burbuja.
- **Instalable como PWA:** funciona a pantalla completa en Android e iOS gracias al Web App Manifest y Service Worker.

---

## Tecnologías utilizadas

- **Frontend:** HTML5, CSS3 y JavaScript Vanilla (sin frameworks ni paso de compilación).
- **Mapa:** [Leaflet](https://leafletjs.com/) + [MapLibre GL](https://maplibre.org/) con estilo vectorial gratuito *Positron* de [OpenFreeMap](https://openfreemap.org/) (datos © OpenStreetMap).
- **Backend / Base de datos (por defecto):** [Supabase](https://supabase.com/) (Auth anónimo, PostgreSQL, Row Level Security y Realtime).

---

## Estructura del repositorio

```text
.
├── index.html            # Interfaz principal y modales
├── styles.css            # Estilos responsivos (móvil, tablet y escritorio)
├── app.js                # Lógica de interfaz, mapa, GPS y eventos
├── api.js                # Capa de acceso a datos (Supabase + Realtime)
├── storage.js            # Sesión local y caché offline en localStorage
├── config.example.js     # Plantilla de configuración (copiar como config.js)
├── supabase_schema.sql   # Script SQL completo (tablas, RPCs, RLS y Realtime)
├── manifest.json         # Manifiesto PWA
├── service-worker.js     # Caché del shell para soporte offline
├── icons/                # Íconos PWA (SVG y PNG 192/512)
├── .gitignore
└── LICENSE
```

---

## Cómo usar este proyecto con tu propia base de datos

No necesitás instalar Node.js ni compilar nada para usar la app: solo descargar el repositorio, conectar tu proyecto de Supabase y servir los archivos estáticos.

### 1. Descargar o clonar el repositorio

```bash
git clone https://github.com/TU-USUARIO/TU-REPOSITORIO.git
cd TU-REPOSITORIO
```

*(También podés hacer clic en **Code → Download ZIP** en GitHub y descomprimir la carpeta).*

### 2. Crear un proyecto gratuito en Supabase

1. Ingresá a [supabase.com](https://supabase.com/) y creá un proyecto nuevo.
2. Esperá a que finalice la creación de la base de datos.

### 3. Habilitar sesiones anónimas en Supabase

Este paso es **obligatorio** para que la app funcione sin pedir email ni contraseña:

1. En el panel de Supabase, andá a **Authentication → Sign In / Providers** (o **Authentication → Providers**).
2. Activá la opción **Allow anonymous sign-ins** y guardá los cambios.

### 4. Crear las tablas, políticas RLS y Realtime

1. En el panel de Supabase, abrí **SQL Editor → New query**.
2. Copiá el contenido completo de [`supabase_schema.sql`](./supabase_schema.sql) y pegalo en el editor.
3. Hacé clic en **Run**.

Esto crea automáticamente:
- Las tablas `bubbles`, `bubble_members` y `vehicles`.
- Las funciones seguras `is_bubble_member`, `join_bubble_by_code` y `leave_bubble`.
- Las políticas de **Row Level Security (RLS)** para que cada usuario solo acceda a sus burbujas.
- La publicación en **Supabase Realtime** para las tres tablas.

### 5. Configurar tus credenciales

1. Copiá el archivo `config.example.js` y renombralo a `config.js` en la misma carpeta raíz.
2. En Supabase, andá a **Project Settings → API** (o **API Keys**) y copiá:
   - **Project URL**
   - **Publishable key** (o **anon public key**)
3. Pegá esos valores en `config.js`:

```js
window.APP_CONFIG = {
  SUPABASE_URL: 'https://tu-proyecto.supabase.co',
  SUPABASE_ANON_KEY: 'tu-clave-publica-anon',
  DEFAULT_MAP_COORDS: [-34.6037, -58.3816], // Opcional: [latitud, longitud] inicial del mapa
};
```

> **Nota sobre seguridad:** `config.js` está incluido en `.gitignore` por defecto para evitar que subas tus credenciales por accidente si hacés un fork. Tené en cuenta que la clave `anon` / `publishable` de Supabase está diseñada para usarse en el frontend, siempre que las políticas RLS estén activas (como las que crea `supabase_schema.sql`).

### 6. Ejecutar en local

Por restricciones de seguridad de los navegadores, el GPS (`navigator.geolocation`) y el Service Worker requieren servir la app por `http://localhost` o `https://` (en lugar de abrir `index.html` con doble clic vía `file://`).

Podés levantar un servidor local con cualquiera de estas opciones desde la carpeta del proyecto:

- **Con Python 3:**
  ```bash
  python -m http.server 8080
  ```
- **Con Node.js (sin instalar nada):**
  ```bash
  npx serve .
  ```
- **Con VS Code:** instalá la extensión **Live Server** y hacé clic en **Go Live**.

Luego abrí `http://localhost:8080` (o el puerto que indique tu servidor) en el navegador.

---

## Despliegue gratuito en la web (GitHub Pages, Netlify o Vercel)

Al ser un sitio 100% estático, podés alojarlo gratis en segundos:

- **GitHub Pages:**
  1. Subí tu copia del repositorio a GitHub.
  2. Si querés que tu sitio desplegado lea `config.js`, quitá la línea `config.js` de `.gitignore` y subí tu `config.js` con tu Project URL y clave pública `anon` (protegida por RLS).
  3. Andá a **Settings → Pages**, elegí la rama principal (`main`) y la carpeta `/ (root)`, y guardá.
- **Netlify / Vercel:** conectá tu repositorio o arrastrá la carpeta (incluyendo `config.js`) para obtener una URL con HTTPS automático lista para instalar como PWA en el celular.

---

## Instalación en el celular (PWA)

Una vez publicada en HTTPS (por ejemplo, GitHub Pages, Netlify o Vercel):

- **Android (Chrome):** abrí la URL → menú `⋮` → **Agregar a la pantalla principal** / **Instalar aplicación**.
- **iOS (Safari):** abrí la URL → botón **Compartir** → **Agregar a pantalla de inicio**.

---

## ¿Querés usar otra base de datos?

Toda la comunicación con el backend está centralizada en [`api.js`](./api.js) bajo el objeto global `window.AppAPI`. Si preferís usar **Firebase**, **PocketBase**, **Appwrite** o tu propia API REST, solo necesitás reemplazar la implementación interna de `api.js` manteniendo los mismos métodos públicos (`ensureSession`, `setAlias`, `listMyBubbles`, `getBubbleContext`, `createBubble`, `joinBubbleByCode`, `updateBubble`, `leaveBubble`, `removeMember`, `deleteBubble`, `addVehicle`, `removeVehicle`, `parkVehicle`, `updateVehicleNote`, `clearVehicleParking` y `subscribeToBubble`).

---

## Licencia

Este proyecto se distribuye bajo la licencia **MIT**. Consultá el archivo [`LICENSE`](./LICENSE) para más detalles.
