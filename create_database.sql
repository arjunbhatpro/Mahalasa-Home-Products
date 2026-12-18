CREATE DATABASE IF NOT EXISTS mahalasa CHARACTER SET utf8mb4;

USE mahalasa;

CREATE TABLE IF NOT EXISTS orders (
	id VARCHAR(36) NOT NULL, 
	user_id VARCHAR(36), 
	total_amount FLOAT, 
	shipping_address TEXT, 
	phone VARCHAR(40), 
	state VARCHAR(255), 
	payment_type VARCHAR(20), 
	order_status VARCHAR(30), 
	payment_status VARCHAR(20), 
	courier_charge FLOAT, 
	expected_delivery VARCHAR(255), 
	created_at VARCHAR(40), 
	updated_at VARCHAR(40), 
	PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS products (
	id VARCHAR(36) NOT NULL, 
	name VARCHAR(255), 
	description TEXT, 
	price FLOAT, 
	stock FLOAT, 
	images JSON, 
	unit VARCHAR(30), 
	available BOOL, 
	coming_soon BOOL, 
	weight_options JSON, 
	piece_options JSON, 
	combo_options JSON, 
	created_at VARCHAR(40), 
	updated_at VARCHAR(40), 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS users (
	id VARCHAR(36) NOT NULL, 
	email VARCHAR(255), 
	phone VARCHAR(40), 
	name VARCHAR(255), 
	`role` VARCHAR(20), 
	password VARCHAR(255), 
	created_at VARCHAR(40), 
	PRIMARY KEY (id), 
	UNIQUE (email), 
	UNIQUE (phone)
);

CREATE TABLE IF NOT EXISTS carts (
	user_id VARCHAR(36) NOT NULL, 
	updated_at VARCHAR(40), 
	PRIMARY KEY (user_id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_items (
	id INTEGER NOT NULL AUTO_INCREMENT, 
	order_id VARCHAR(36) NOT NULL, 
	product_id VARCHAR(36), 
	product_name VARCHAR(255), 
	quantity FLOAT, 
	price FLOAT, 
	unit VARCHAR(30), 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES orders (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
	id VARCHAR(36) NOT NULL, 
	order_id VARCHAR(36) NOT NULL, 
	transaction_id VARCHAR(255), 
	amount FLOAT, 
	status VARCHAR(30), 
	created_at VARCHAR(40), 
	updated_at VARCHAR(40), 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES orders (id) ON DELETE CASCADE, 
	UNIQUE (transaction_id)
);

CREATE TABLE IF NOT EXISTS cart_items (
	id INTEGER NOT NULL AUTO_INCREMENT, 
	user_id VARCHAR(36) NOT NULL, 
	product_id VARCHAR(36), 
	quantity FLOAT, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES carts (user_id) ON DELETE CASCADE
);
