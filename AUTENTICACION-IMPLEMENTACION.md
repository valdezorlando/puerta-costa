# Autenticación: almacenamiento PostgreSQL

Esta migración agrega únicamente la estructura de identidad y sesiones. No crea usuarios, no guarda contraseñas iniciales y no habilita login por sí sola.

## Tablas
- `usuarios`: nombre de usuario único, hash scrypt y salt por separado, rol admin/chofer y estado.
- `sesiones`: hash del token opaco, hash CSRF, usuario, expiración y último uso. El token original solo debe vivir en cookie HttpOnly.
- `asignaciones_chofer`: asociación de usuario chofer a auto, con una sola asignación activa por vehículo.

## Reglas de implementación
- Usar `crypto.scrypt` con salt aleatorio por usuario y comparación con `timingSafeEqual`.
- Generar tokens de sesión y CSRF con `crypto.randomBytes`; guardar solo hashes SHA-256.
- Cookies HttpOnly, Secure en producción, SameSite=Lax, Path=/ y Max-Age corto/renovable.
- Aplicar CSRF y validar Origin en métodos que mutan datos.
- El bootstrap admin debe ser de un solo uso y requerir variables de entorno. Nunca incorporar credenciales al repo.
- Invalidar sesiones al desactivar usuario o cambiar contraseña.
- Limpiar sesiones expiradas periódicamente.
- Los choferes solo pueden consultar/operar el vehículo asignado, comprobado desde la base, nunca desde un parámetro del navegador.

## Estado
Estructura aplicada únicamente a la rama Neon `migration-test`. No hay usuarios reales ni login habilitado.
