"""Small standalone helpers for reliable environment-variable parsing."""
import os


def mysql_port(value=None):
    if value is None:
        value = os.getenv('MYSQL_PORT', '')
    raw = str(value).strip() or '3306'
    try:
        port = int(raw)
    except ValueError:
        raise ValueError('MYSQL_PORT must be a numeric port (3306 for Railway private MySQL).') from None
    if not 1 <= port <= 65535:
        raise ValueError('MYSQL_PORT must be between 1 and 65535.')
    return port


def mysql_env():
    settings = {
        'host': (os.getenv('MYSQL_HOST') or '').strip(),
        'username': (os.getenv('MYSQL_USER') or '').strip(),
        'password': os.getenv('MYSQL_PASSWORD') or '',
        'database': (os.getenv('MYSQL_DATABASE') or '').strip(),
        'port': mysql_port(),
    }
    # On Railway, never silently default a missing database reference to localhost.
    if os.getenv('RAILWAY_PROJECT_ID') or os.getenv('RAILWAY_ENVIRONMENT_ID'):
        missing = [key for key, field in [('MYSQL_HOST', 'host'), ('MYSQL_USER', 'username'), ('MYSQL_PASSWORD', 'password'), ('MYSQL_DATABASE', 'database')] if not settings[field]]
        if missing:
            raise ValueError('Missing or empty Railway backend variables: ' + ', '.join(missing) + '. Check the MySQL service references.')
        if settings['host'] in ('localhost', '127.0.0.1', '::1'):
            raise ValueError('MYSQL_HOST points to localhost. Use the Railway MySQL private hostname.')
    else:
        settings['host'] = settings['host'] or '127.0.0.1'
        settings['username'] = settings['username'] or 'root'
        settings['database'] = settings['database'] or 'mahalasa'
    return settings
