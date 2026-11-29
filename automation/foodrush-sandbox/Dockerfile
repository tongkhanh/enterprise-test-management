FROM php:8.3-apache

RUN docker-php-ext-install mysqli
COPY start.php /usr/local/lib/foodrush-sandbox/start.php
ENTRYPOINT ["php", "/usr/local/lib/foodrush-sandbox/start.php"]
CMD ["apache2-foreground"]
