# Registro de Vacunación — Caja Petrolera de Salud (Departamental La Paz)

Aplicación web sencilla en **una sola pantalla** para reemplazar la planilla mensual de Excel (`REGISTRO DE VACUNACIÓN DENTRO DEL SERVICIO`), manteniendo el llenado horizontal, los encabezados visibles de 3 niveles, las columnas de vacunas codificadas por color, el cálculo automático de edad, la exportación nativa a `.xlsx` (Oficio Horizontal) y el almacenamiento centralizado en **PostgreSQL**.

---

## Características principales

- **Una sola pantalla horizontal:** Elimina las 31 hojas diarias y bloques duplicados del Excel original. Incluye filtros rápidos por **Hoy**, **Mes**, **Rango de fechas (`Desde` – `Hasta`)** y **Todo**, más buscador instantáneo por nombre o C.I./celular.
- **Encabezados y columnas clave fijos:**
  - Encabezado fijo superior de 3 niveles (**Grupo → Subgrupo/Vacuna → Dosis**).
  - Al recorrer horizontalmente hacia la derecha, permanecen visibles `N°`, `NOMBRE Y APELLIDO`, `EDAD` y `SEXO (F | M)`, mientras que `FECHA`, `C.I. O CELULAR` y `FECHA DE NACIMIENTO` se ocultan para dar más espacio a las vacunas.
  - Fila **TOTALES** fija en la parte inferior con sumatoria numérica en tiempo real.
- **Llenado ágil tipo planilla:**
  - Fila vacía (`+`) siempre lista al final para escribir continuamente sin abrir formularios extras.
  - Fechas en formato `yyyy-mm-dd` con máscara automática al escribir dígitos.
  - Cálculo automático de **EDAD** exacto al formato del Excel (`4m,12d` para menores de 1 año, `2a5m` para mayores) y resaltado del grupo de edad sugerido con barra de salto rápido (**Ir a grupo**).
  - Marcado con **check (`✓`)** mediante clic o teclado (`1`, `Espacio`, `Supr`/`0` y flechas de navegación).
- **Reportes históricos y exportación:**
  - Modal **Reportes** para consultar estadísticas por **Mes** o **Rango de fechas**, conservando intactas columnas históricas aunque posteriormente se archiven o agreguen nuevas vacunas.
  - **Exportar Excel (`.xlsx`):** Generador OpenXML nativo sin dependencias externas ni advertencias en Microsoft Excel, con colores originales, encabezados rotados, fórmulas `=SUM(...)`, filas `1:4` repetidas en cada página (`_xlnm.Print_Titles`), hoja **Oficio Horizontal (`paperSize="14"`)** y márgenes mínimos.
  - **Imprimir (`Ctrl+P`):** Configurado en CSS `@page` para hoja **Oficio Horizontal (`13in × 8.5in`)**, columnas estrechas, banner institucional y encabezados repetidos en cada página.
  - **Exportar CSV** y respaldo completo en **JSON** (exportación e importación).
- **Diseño adaptativo para celular (`<= 768px`):**
  - Cabecera compacta con menú **`☰ Menú`** y barra plegable **`Filtros ▾`** para maximizar el espacio útil de pantalla.
  - Vista en **tarjetas por paciente** con ficha táctil de vacunación (`+ Nuevo paciente` / `Vacunar / Editar`), cálculo de edad en vivo, grupo de edad sugerido desplegado automáticamente y filtro rápido de vacunas, más botón **`Tabla` / `Tarjetas`** para alternar con la sábana horizontal.
- **Control de acceso, roles y seguridad (`/login` y `/admin`):**
  - Toda la aplicación (planilla, reportes, exportaciones y panel admin) exige autenticación con usuario y contraseña (`scrypt` + cookie `HttpOnly`).
  - **Tres categorías de usuario** validadas en servidor y frontend:
    - `registrador`: Edición completa de registros de vacunación e informes/exportaciones (`Excel`, `CSV`, `Imprimir`). Sin acceso a `/admin`, edición de vacunas, logs ni configuración del servicio.
    - `responsable`: Todo lo de `registrador` + edición de datos del servicio, edición de esquema de vacunas (**Grupos / Subgrupos / Dosis**), respaldos JSON y visualización de **Logs de Auditoría**.
    - `administrador`: Control total — todo lo de los anteriores + gestión de usuarios (`crear`, `editar rol`, `desactivar`, `restablecer clave`), configuración de tiempo de **Autologout** (predeterminado `15` min) y opción de **Limpieza / Cierre Anual (1 de Enero)** para vaciar registros de pacientes manteniendo usuarios, esquema y logs intactos.
  - **Auditoría inmutable (`audit_logs`):** Registra inicios/cierres de sesión, intentos fallidos, creación/modificación/eliminación de registros (con detalle de campos cambiados), cambios de vacunas, usuarios, exportaciones y cierres anuales. Protegida con trigger PostgreSQL (`BEFORE UPDATE OR DELETE`) que impide modificar o borrar logs de cualquier forma.
  - **Autologout por inactividad:** Cierre automático de sesión por inactividad tanto en navegador como en servidor (`15` min por defecto, configurable de `1` a `1440` min por el Administrador).
  - **Panel de gestión (`/admin`):**
    - Permite añadir, renombrar, cambiar color, reordenar y archivar/reactivar **Grupos** (ej. `7 A 49 AÑOS`), **Subgrupos** (ej. `ANTI TETÁNICA`) y **Dosis** (ej. `1, 2, 3, 4, 5`).
    - Las claves internas de cada dosis (`dose.key`) son inmutables; agregar o archivar campos **no altera los registros guardados anteriormente**.

---

## Arquitectura y estructura del proyecto

```text
REGISTRO VACUNAS SIMPLE/
├── server.js                 # Servidor HTTP Node.js local/Ubuntu (puerto 3456)
├── server-handler.js         # Manejador compartido (API REST, estáticos, RBAC y auth)
├── api/index.js              # Punto de entrada Serverless para Vercel
├── vercel.json               # Enrutamiento Vercel (rewrites a /api/index)
├── db.js                     # Capa de acceso a PostgreSQL (pg.Pool, transacciones y migración)
├── xlsx.js                   # Generador nativo de archivos .xlsx (OpenXML + zlib)
├── shared/
│   └── schema.js             # Esquema base (14 grupos, 79 dosis), cálculo de edad y helpers
├── views/
│   ├── index.html            # Planilla principal protegida en una pantalla
│   ├── app.js                # Lógica de planilla, máscara yyyy-mm-dd, teclado y reportes
│   ├── admin.html            # Panel de gestión protegido (vacunas, logs, usuarios, autologout, cierre anual)
│   └── admin.js              # Gestión de esquema, visor de logs, usuarios y cierre anual
├── public/
│   ├── login.html            # Pantalla pública de inicio de sesión (/login)
│   ├── login.js              # Lógica de acceso y avisos de cierre/inactividad
│   ├── session.js            # Guardia 401, limpieza de caché al salir y monitor de autologout
│   ├── styles.css            # Estilos sticky, grid horizontal e impresión Oficio
│   └── admin.css             # Estilos del panel administrador y login
├── assets/
│   └── logo-cps.png          # Logo institucional extraído de la planilla original
├── deploy/
│   ├── setup-postgres.sql    # Script SQL para crear rol vacunas_user y BD registro_vacunas
│   ├── vacunas.service       # Unidad systemd para Ubuntu Server
│   └── UBUNTU_DESPLIEGUE.md  # Guía resumida de despliegue
├── .env.example              # Plantilla de variables de entorno (sin secretos)
├── .gitignore                # Excluye .env, node_modules/ y data/
├── package.json              # Configuración ESM y dependencia única: pg
├── Informe_Sistema_Registro_Vacunacion.pdf  # Informe ejecutivo formal para Área Administrativa
└── Iniciar Registro.bat      # Lanzador rápido local en Windows
```

---

## Base de datos PostgreSQL

Al iniciar `server.js`, [db.js](db.js) crea automáticamente las tablas si no existen:

- `config`: datos institucionales editables (`regional`, `licenciada1`, `licenciada2`, `horario`) y configuración (`idle_timeout_minutes`, predeterminado `15`).
- `vaccine_schema`: versión actual del esquema de vacunas (`schema_json` en `JSONB`).
- `records`: pacientes registrados (`id`, `fecha`, `ci_celular`, `nombre`, `fecha_nacimiento`, `sex`, `nota`, `schema_version`, `created_at`, `updated_at`).
- `record_doses`: dosis aplicadas por paciente (`record_id`, `dose_key`, `value`), con borrado en cascada y clave inmutable.
- `users` y `user_sessions`: usuarios con roles (`registrador`, `responsable`, `administrador`), hash `scrypt` y sesiones con expiración deslizante por inactividad.
- `audit_logs`: bitácora inmutable (`id`, `created_at`, `actor_username`, `actor_role`, `action`, `entity_type`, `entity_id`, `summary`, `details_json`, `ip_address`) protegida con trigger PostgreSQL contra `UPDATE` y `DELETE`.

*(Nota: Si existen respaldos previos en `data/vacunas.db` o `data/registro_vacunas.json` y la tabla `records` está vacía, `db.js` los migra automáticamente al arrancar).*

---

## Entorno de producción actual (Dónde está levantado)

El sistema se encuentra desplegado y corriendo en el servidor local de la clínica:

- **Servidor:** `svr-odonto` — **Ubuntu Server 26.04.1 LTS**
- **IP en red local:** `192.168.207.19`
- **Puerto:** `3456` (escuchando en `0.0.0.0:3456`, abierto en `ufw`)
- **URLs de acceso:**
  - Planilla principal: `http://192.168.207.19:3456`
  - Panel Administrador: `http://192.168.207.19:3456/admin`
- **Ruta en el servidor:** `/opt/registro-vacunas`
- **Runtime y BD:** Node.js `v24.24.0` + PostgreSQL (base `registro_vacunas`, usuario `vacunas_user`)
- **Servicio `systemd`:** `/etc/systemd/system/vacunas.service` (ejecutándose bajo el usuario `www-data`, inicio automático con el sistema y reinicio automático ante fallos).
- **Administración remota:** Gestionado desde Windows mediante **Cockpit** (Terminal y panel de Servicios).

---

## Cómo se subió y desplegó en el servidor Ubuntu (paso a paso)

### 1. Empaquetar desde Windows (sin `.env` ni `node_modules`)
En PowerShell dentro de la carpeta del proyecto:
```powershell
Compress-Archive -Path "package.json","package-lock.json","server.js","server-handler.js","db.js","xlsx.js",".env.example","views","public","shared","assets","deploy" -DestinationPath "$env:USERPROFILE\Desktop\registro-vacunas.zip" -Force
```

### 2. Transferir el paquete al servidor Ubuntu
```powershell
scp "$env:USERPROFILE\Desktop\registro-vacunas.zip" administrador@192.168.207.19:/tmp/
```

### 3. Instalar dependencias del sistema en Ubuntu (vía Cockpit → Terminal)
```bash
sudo apt update && sudo apt install -y postgresql postgresql-contrib unzip curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
```

### 4. Descomprimir e instalar paquete `pg`
```bash
sudo mkdir -p /opt/registro-vacunas
sudo unzip -o /tmp/registro-vacunas.zip -d /opt/registro-vacunas
cd /opt/registro-vacunas
sudo npm install --omit=dev
```

### 5. Crear base de datos PostgreSQL y archivo `.env`
```bash
# Editar contraseña en deploy/setup-postgres.sql antes de ejecutar
sudo nano /opt/registro-vacunas/deploy/setup-postgres.sql
sudo -u postgres psql -f /opt/registro-vacunas/deploy/setup-postgres.sql

# Crear .env con la misma contraseña en PGPASSWORD
sudo cp /opt/registro-vacunas/.env.example /opt/registro-vacunas/.env
sudo nano /opt/registro-vacunas/.env
```

### 6. Permisos, servicio `systemd` y firewall
```bash
sudo mkdir -p /opt/registro-vacunas/data
sudo chown -R www-data:www-data /opt/registro-vacunas
sudo chmod 600 /opt/registro-vacunas/.env

sudo cp /opt/registro-vacunas/deploy/vacunas.service /etc/systemd/system/vacunas.service
sudo systemctl daemon-reload
sudo systemctl enable --now vacunas
sudo ufw allow 3456/tcp
```

### Comandos útiles de mantenimiento en Ubuntu
```bash
# Ver estado y logs del servicio
sudo systemctl status vacunas --no-pager
sudo journalctl -u vacunas -n 30 --no-pager

# Reiniciar después de actualizar archivos
sudo systemctl restart vacunas

# Respaldo manual de la base de datos PostgreSQL
sudo -u postgres pg_dump -Fc registro_vacunas > /tmp/vacunas_$(date +%F).dump
```

---

## Entorno de demostración en la nube (Vercel + Neon PostgreSQL)

Además del despliegue interno en `svr-odonto`, el proyecto está adaptado para ejecutarse como demo en **Vercel** mediante `api/index.js` + `vercel.json`:

- **URL pública:** `https://registrovacunatorio.vercel.app`
- **Base de datos:** Neon Serverless PostgreSQL conectada al proyecto (`DATABASE_URL` / SSL automático en `db.js`).
- **Seguridad de vistas:** las vistas protegidas viven fuera de `public/` (en `views/`) y solo se entregan tras validar la cookie `vacunas_session` y el rol del usuario.

---

## Ejecución local en Windows (desarrollo / pruebas)

1. Instalar **Node.js 24+** y **PostgreSQL**.
2. Ejecutar `deploy/setup-postgres.sql` con `psql` (cambiando la contraseña).
3. Copiar `.env.example` como `.env` con tus credenciales locales.
4. Instalar dependencias y arrancar:
   ```powershell
   npm install
   ```
   Luego ejecutar `Iniciar Registro.bat` (o `node server.js`).

---

## Seguridad

- **Nunca** subas el archivo `.env` ni contraseñas reales al repositorio.
- Usuario administrador inicial por defecto: `admin` / `admin1234` (configurable con `ADMIN_INIT_PASS` en `.env`). Cámbialo inmediatamente al ingresar por primera vez y crea usuarios individuales para cada `Registrador` y `Responsable`.
- Los logs de auditoría (`audit_logs`) no pueden modificarse ni eliminarse desde la aplicación ni directamente vía SQL sin privilegios de superusuario para eliminar el trigger, y se conservan tras ejecutar el **Cierre Anual**.
