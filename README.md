# SIFAR-H · Sistema Integral de Farmacia, Abasto y Reservas Hospitalarias

Piloto: HAE "Agustín O'Horán" (CLUES YNIMB000036), IMSS-BIENESTAR Yucatán.
Versión 3 (13/12/2026): cuentas individuales, perfiles con atribuciones, monitoreo por criticidad y descarga en Excel, CSV y PDF.

## Qué cambió respecto de la versión anterior

| Antes | Ahora |
|---|---|
| Una clave compartida por perfil, guardada en Netlify (`SIFAR_CLAVE_ALMACEN`, `SIFAR_CLAVE_FARMACIA`, etc.) | Cada persona tiene su usuario y su contraseña. Las cuentas se dan de alta dentro de la aplicación |
| `SIFAR_SECRETO` obligatorio | Ya no es necesario. La firma de sesiones se genera sola en la base de datos |
| 6 perfiles fijos | 10 perfiles base. El Administrador maestro crea perfiles nuevos y ajusta atribuciones por persona |
| Catálogo HAEAO | Catálogo por criticidad CPM 2027-2028 (1,618 claves: medicamentos, nutriología, controlados y material de curación) |

## Variables de entorno en Netlify

Solo una variable necesita valor:

| Variable | Para qué sirve |
|---|---|
| `SIFAR_CLAVE_ADMIN` | Llave de instalación. Se pide una sola vez, para crear la cuenta del Administrador maestro. Elija una frase larga que solo usted conozca |

Pasos en Netlify: Project configuration → Environment variables → `SIFAR_CLAVE_ADMIN` → Edit → capture el valor en **todos los contextos** (Production, Deploy Previews, Branch deploys, Local) → Save.
Revise que la lista muestre **1 value** o más, no "0 values". Ese fue el error anterior.

Puede **borrar** `SIFAR_SECRETO` y todas las demás `SIFAR_CLAVE_*` (CONSULTA, ALMACEN, FARMACIA, FCE, SERVICIOS, DIRECCION). Ya no se usan.

## Subir esta versión al repositorio de GitHub que alimenta `sifar-h`

1. En GitHub abra el repositorio → **Add file → Upload files**.
2. Arrastre el contenido de esta carpeta respetando las rutas:
   - `public/index.html` (reemplaza)
   - `public/app.js` (nuevo)
   - `netlify/functions/api.mjs` (reemplaza)
   - `netlify/functions/semilla.json` (nuevo)
   - `netlify/database/migrations/20261213000000_usuarios_perfiles_criticidad.sql` (nuevo)
   - `README.md`, `package.json`, `netlify.toml` (reemplazan)
3. **Borre** `netlify/functions/datos.json`: abra el archivo en GitHub → menú de tres puntos → Delete file → Commit.
4. **No toque** `netlify/database/migrations/20261127000000_esquema_inicial.sql`. Ya está aplicado; si se modifica o se borra, Netlify bloquea la publicación.
5. Commit. Netlify publica solo. En Deploys, verifique que el log diga que la migración nueva se aplicó y que el estado sea **Published**.

## Primer ingreso

1. Abra la dirección del sitio. Aparece **Configuración inicial: cuenta del Administrador maestro**.
2. Capture la llave de instalación (el valor de `SIFAR_CLAVE_ADMIN`), su nombre, un usuario (ej. `jehu.aguilar`) y una contraseña de 10 caracteres o más, con letras y números.
3. Esta pantalla no vuelve a aparecer. Desde ese momento se entra con usuario y contraseña.

## Perfiles base

| Perfil | Puede |
|---|---|
| Administrador maestro | Todo. Además crea y modifica perfiles, permite o bloquea atribuciones de cualquier usuario (incluida la Administración) y asigna perfiles de Administración |
| Administración | Alta de usuarios, asignación de perfil y servicios, restablecer contraseñas, autorizar cambios de fondo fijo, umbrales, catálogo, CPM, bitácora. No crea perfiles ni modifica cuentas de Administración |
| Almacén general | Movimientos y cortes del almacén |
| Farmacia hospitalaria | Movimientos, surtimiento a servicios y fondos fijos de todos los servicios |
| Farmacia de consulta externa | Dispensación y cortes de su farmacia |
| Servicio (enfermería) | Solo sus servicios asignados: corte del fondo fijo, propuesta de cambios a la dotación, requerimientos urgentes y confirmación de recepción |
| Responsable sanitario | Actas de diferencia (ajuste o merma) de psicotrópicos y estupefacientes en cualquier ubicación |
| Dirección del hospital | Consulta, descargas y escalamiento |
| Supervisión estatal | Consulta, descargas y escalamiento (N4 y N5) |
| Monitoreo | Consulta y descargas |

Reglas que el sistema hace cumplir:
- Debe existir siempre al menos un Administrador maestro activo. Nadie puede desactivarse ni cambiar su propio perfil.
- Un usuario de servicio solo opera los servicios que tiene asignados. Un cambio a la dotación del fondo fijo entra en vigor cuando la Administración lo autoriza.
- Cuando se cambian atribuciones, perfiles o se desactiva una cuenta, la sesión de esa persona se cierra de inmediato.
- Tras 5 intentos fallidos la cuenta se bloquea 15 minutos. El restablecimiento la desbloquea y genera una contraseña temporal que se muestra **una sola vez** y que el usuario debe cambiar al entrar.

## Monitoreo por criticidad

Vista **Monitoreo por criticidad**: pestañas Extrema, Alta, Media, Sin clasificar y Todas; filtros por grupo CNIS (010, 030, 040, 060), por ubicación y por estado.
Umbrales iniciales: desabasto con menos de 3 días de inversión, abasto desde 8 días, riesgo entre ambos. Son iguales en las cuatro criticidades y la Administración los ajusta por criticidad.
Una clave EXTREMA sin abasto se marca **Crítico**.

## Cargas y descargas

| Qué | Carga (Excel o CSV) | Descarga |
|---|---|---|
| Existencias de cada ubicación | Corte inicial o inventario físico: columnas de clave y existencia | Excel, CSV, PDF |
| Existencias consolidadas, monitoreo, controlados, conciliación, fondos fijos, anexo N5 | — | Excel, CSV, PDF |
| Catálogo por criticidad | Formato del archivo "Claves por criticidad hospitales CPM" | — |
| CPM | Columnas de clave y CPM; del hospital o propio de una ubicación | — |
| Bitácora | — | CSV |

El CPM queda preparado para que cada ubicación tenga uno propio. Si una ubicación no tiene CPM propio, usa el del hospital.

## Datos que conviene validar

- La clave 608410296 (SUTURAS polipropileno 3-0, EXTREMA) viene en el archivo de criticidad como número, sin puntos. No se cargó. Probablemente es 060.841.0296; confírmela y cárguela con el catálogo.
- 010.000.4164.00 aparece en dos hojas del archivo HAEAO. Se conservó el renglón de la hoja de CBM (CPM 100, existencia 338).
- 010.000.2740.00 traía texto pegado a la clave en el archivo de abasto; se corrigió.
- Radiología (070) y Laboratorio (080) se excluyen del catálogo de esta fase.

## Seguridad

- Las contraseñas se guardan cifradas (scrypt con sal). Nadie, ni la Administración, puede verlas.
- No se registran datos personales de pacientes.
- Nunca comparta contraseñas por chat ni por correo. La contraseña temporal se entrega en persona o por un medio institucional.
