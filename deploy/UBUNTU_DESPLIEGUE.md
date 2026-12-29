# Despliegue en Ubuntu Server 26.04.1 LTS (PostgreSQL + Node.js)

## 1. Instalar PostgreSQL y Node.js en Ubuntu Server
```bash
sudo apt update
sudo apt install -y postgresql postgresql-contrib curl ca-certificates
# Instalar Node.js 24 LTS (si aún no está instalado)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
```

## 2. Crear la base de datos y usuario en PostgreSQL
Edita la contraseña en `deploy/setup-postgres.sql` y ejecútalo:
```bash
sudo -u postgres psql -f deploy/setup-postgres.sql
```
*(Al iniciar `server.js`, el sistema crea todas las tablas automáticamente y migra datos previos de `data/` si existieran).*

## 3. Copiar el proyecto y configurar `.env`
```bash
sudo mkdir -p /opt/registro-vacunas
sudo cp -r ./* /opt/registro-vacunas/
cd /opt/registro-vacunas
cp .env.example .env
nano .env   # Coloca la misma contraseña de PGPASSWORD
npm install --omit=dev
sudo chown -R www-data:www-data /opt/registro-vacunas
```

## 4. Activar servicio automático (`systemd`) y firewall
```bash
sudo cp /opt/registro-vacunas/deploy/vacunas.service /etc/systemd/system/vacunas.service
sudo systemctl daemon-reload
sudo systemctl enable --now vacunas
sudo systemctl status vacunas

# Si usas UFW, permitir acceso desde la red local al puerto 3456:
sudo ufw allow 3456/tcp
```

## 5. Acceso desde cualquier PC del consultorio
- Planilla principal: `http://IP-DEL-SERVIDOR:3456`
- Panel Administrador: `http://IP-DEL-SERVIDOR:3456/admin`

## 6. Respaldo automático diario de PostgreSQL
```bash
# Ejemplo de cron diario (02:00 AM):
sudo -u postgres pg_dump -Fc registro_vacunas > /var/backups/vacunas_$(date +\%F).dump
```
