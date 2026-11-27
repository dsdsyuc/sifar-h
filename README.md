# SIFAR-H · Sistema Integral de Farmacia, Abasto y Reservas Hospitalarias

Piloto del HAE "Agustín O'Horán" (CLUES YNIMB000036). Estrategia del Control Territorial del Abasto Hospitalario, IMSS-BIENESTAR Yucatán.

Esta guía sirve para publicar el sistema **a mano**, en cuentas propias de GitHub y Netlify, sin depender de claude.ai.

---

## 1. Qué contiene este paquete

| Archivo o carpeta | Para qué sirve |
| --- | --- |
| `public/index.html` | La aplicación que ven los usuarios: tablero, existencias, Almacén general, Farmacia hospitalaria, Farmacia de consulta externa, conciliación, fondos fijos, requerimientos, controlados, escalamiento y escaneo |
| `netlify/functions/api.mjs` | El servidor. Valida el inicio de sesión, los permisos de cada perfil y que ninguna salida supere el saldo. Guarda todo en la base de datos |
| `netlify/functions/datos.json` | Catálogo, CPM, existencias iniciales, fondos fijos y monitoreo del 26/11/2026. Solo se entrega a usuarios con sesión iniciada |
| `netlify/database/migrations/` | La estructura de la base de datos (7 tablas). Netlify la aplica sola en cada despliegue |
| `netlify.toml` | La configuración de Netlify |
| `package.json` | Las dependencias del servidor |

## 2. Antes de empezar

- **Necesita dos cuentas nuevas**, de preferencia con un correo institucional, para que el sistema no dependa de una cuenta personal: una en **GitHub** (https://github.com) y otra en **Netlify** (https://www.netlify.com).
- **Plan de Netlify.** La base de datos de Netlify solo existe en los planes por créditos, que son los que reciben todas las cuentas nuevas. El plan gratuito incluye 300 créditos al mes. La base consume créditos mientras está activa y se apaga sola cuando nadie la usa. Si el piloto agota los créditos, el plan Personal cuesta 9 USD al mes.
- **Visto bueno institucional.** El sistema guarda información de abasto (claves, existencias, movimientos y nombres de quienes los registran) en servidores de Netlify. No guarda datos de pacientes. Antes de usarlo en operación real, confirme con el área de Tecnologías de la Información de la Coordinación Estatal que se puede usar un servicio en la nube.

## 3. Prepare las claves de acceso

El sistema tiene seis perfiles. Cada uno entra con una clave propia, que usted define. Escríbalas en un lugar seguro antes de empezar; las va a capturar en Netlify en el paso 6.

| Variable en Netlify | Perfil | Qué puede hacer |
| --- | --- | --- |
| `SIFAR_SECRETO` | — (no es una clave de usuario) | Firma las sesiones. Debe ser una cadena aleatoria de **al menos 32 caracteres** |
| `SIFAR_CLAVE_ADMIN` | Administración | Todo, incluida la descarga de la bitácora |
| `SIFAR_CLAVE_ALMACEN` | Almacén general | Movimientos y corte del almacén |
| `SIFAR_CLAVE_FARMACIA` | Farmacia hospitalaria | Movimientos, corte y surtimiento de fondos fijos |
| `SIFAR_CLAVE_CONSULTA` | Farmacia de consulta externa | Dispensación por receta, movimientos y corte |
| `SIFAR_CLAVE_SERVICIOS` | Servicios (enfermería) | Requerimientos urgentes, corte de fondo fijo, confirmación de recepción |
| `SIFAR_CLAVE_MONITOR` | Monitoreo (solo consulta) | Ver todo y marcar "enterado"; no registra movimientos |

Para generar `SIFAR_SECRETO` en Windows, abra **PowerShell** y escriba:

```powershell
[guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
```

Copie el resultado, que son 64 caracteres. Las claves de los perfiles deben tener al menos 12 caracteres y no repetirse entre perfiles.

## 4. Suba el proyecto a GitHub

1. Entre a GitHub con la cuenta nueva y active la verificación en dos pasos (Settings → Password and authentication).
2. Arriba a la derecha, pulse **+** → **New repository**.
3. Nombre: `sifar-h`. Visibilidad: **Private**. No marque ninguna casilla para agregar un README. Pulse **Create repository**.
4. En la página del repositorio vacío, pulse el enlace **uploading an existing file**.
5. Descomprima el ZIP en su computadora. Abra la carpeta `sifar-h` y **arrastre todo su contenido** a la página de GitHub: las carpetas `public` y `netlify` y los archivos `netlify.toml`, `package.json` y `README.md`. Arrastre lo que está **dentro** de la carpeta `sifar-h`, no la carpeta misma.
6. Espere a que termine la carga y revise que la lista muestre `netlify/functions/api.mjs` y `netlify/database/migrations/...sql`.
7. Abajo escriba un mensaje, por ejemplo "Versión inicial SIFAR-H", y pulse **Commit changes**.

Comprobación: en la página principal del repositorio deben verse las carpetas `netlify` y `public`, y los archivos `netlify.toml`, `package.json` y `README.md`.

## 5. Conecte Netlify con GitHub

1. Entre a Netlify y regístrese con **Sign up with GitHub**, usando la misma cuenta nueva.
2. En el panel, pulse **Add new project** → **Import an existing project** → **GitHub**.
3. GitHub le pedirá autorizar la aplicación de Netlify. Elija **Only select repositories**, marque `sifar-h` y confirme.
4. Elija el repositorio `sifar-h`.
5. Netlify lee la configuración de `netlify.toml`. Verifique que el directorio de publicación diga `public` y el de funciones, `netlify/functions`. No cambie nada más.

## 6. Capture las variables antes del primer despliegue

En esa misma pantalla, antes de pulsar Deploy, busque **Add environment variables** (o **Environment variables**). Capture las siete variables del paso 3, una por una, con su nombre exacto en mayúsculas.

Si ya pulsó Deploy, no pasa nada: vaya a **Project configuration → Environment variables**, captúrelas ahí y después, en **Deploys**, pulse **Trigger deploy → Deploy project**.

## 7. Despliegue

1. Pulse **Deploy**. El despliegue tarda de uno a tres minutos.
2. En ese primer despliegue, Netlify crea la base de datos PostgreSQL y aplica la estructura (`netlify/database/migrations`). Usted no tiene que hacer nada.
3. Cuando el estado diga **Published**, abra el enlace del proyecto.
4. Cambie el nombre del sitio: **Project configuration → General → Change project name**, por ejemplo `sifar-h-ohoran`. La dirección quedará como `https://sifar-h-ohoran.netlify.app`.
5. Las cuentas nuevas de Netlify crean los proyectos como **privados**. Si al abrir el enlace Netlify le pide iniciar sesión, publique el proyecto desde su configuración para que el personal del hospital pueda entrar. El acceso sigue protegido por las claves de SIFAR-H.

## 8. Verifique que todo funciona

1. Abra la dirección del sitio. Debe aparecer la pantalla de **inicio de sesión de SIFAR-H**.
2. Entre como **Administración**. Arriba debe aparecer "Sesión: su nombre · perfil Administración · datos sincronizados".
3. En **Tablero directivo** debe verse "Abasto efectivo de 60.2 %", que es el corte del 26/11/2026.
4. En **Farmacia hospitalaria** deben aparecer las existencias del archivo de abasto. En **Almacén general** y **Farmacia de consulta externa** aparecerá "Aún no tiene corte inicial". Ahí se carga el inventario de cada una.
5. Abra el sitio en un segundo equipo o en el celular con otro perfil. Levante un requerimiento urgente de prueba y compruebe que la alerta aparece en el primer equipo en menos de 30 segundos. Luego confírmelo como recibido para apagarla.

Si algo falla: en Netlify, **Deploys** → el último despliegue → **Deploy log**. Los errores del servidor se ven en **Logs → Functions → api**.

| Mensaje | Causa y solución |
| --- | --- |
| "Falta configurar SIFAR_SECRETO" | La variable no existe o tiene menos de 32 caracteres. Captúrela y vuelva a desplegar |
| "Ese perfil no tiene clave configurada" | Falta la variable `SIFAR_CLAVE_...` de ese perfil |
| "database feature not available for this account" | La cuenta tiene un plan antiguo. Cambie a un plan por créditos |
| "Error interno del servidor" | Revise **Logs → Functions → api** |

## 9. Primer día de operación

1. **Almacén general** y **Farmacia de consulta externa** cargan su inventario: menú de la ubicación → **Corte inicial o inventario físico** → Excel o CSV con columnas de clave y existencia. Sirve el formato del archivo de abasto.
2. Si la existencia de la Farmacia hospitalaria cambió desde el 26/11, cargue también su corte actualizado.
3. Desde ese momento, toda entrada, salida, transferencia, dispensación o surtimiento se registra en el sistema, y los saldos se mueven solos.
4. Cambie las claves de acceso una vez al mes y cada vez que alguien deje el puesto: **Project configuration → Environment variables**, edite el valor y vuelva a desplegar.

## 10. Actualizaciones futuras

- **Cambiar la aplicación:** en GitHub, abra el archivo, pulse el lápiz (Edit), haga el cambio y **Commit changes**. Netlify vuelve a desplegar solo.
- **Cambiar la base de datos:** agregue un archivo **nuevo** en `netlify/database/migrations/` con un número mayor al nombre, por ejemplo `20261215000000_agrega_columna.sql`. **Nunca edite ni borre una migración que ya se aplicó**, porque Netlify rechaza el despliegue.
- **Respaldos:** el perfil de Administración descarga la bitácora en CSV desde el tablero. Netlify guarda copias automáticas de la base de datos según el plan.

## 11. Reglas que el servidor hace cumplir

- Ninguna salida puede superar el saldo de su ubicación, ni siquiera si dos personas la intentan al mismo tiempo.
- Cada perfil solo mueve existencias de su ubicación.
- Una transferencia descuenta del origen al enviarse y suma en el destino solo cuando el destino la confirma. Si el destino la rechaza, se reintegra al origen.
- En los controlados (grupo 040), el lote es obligatorio y la recepción la confirma una persona distinta de la que envió.
- La dispensación en consulta externa exige el folio de receta. Los ajustes y las mermas exigen un motivo.
- Cada acción queda en la bitácora, con el nombre de quien la hizo, su perfil y la hora.
