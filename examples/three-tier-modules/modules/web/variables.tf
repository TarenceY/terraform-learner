variable "vpc_id" {
  type = string
}
variable "vpc_cidr" {
  type = string
}
variable "public_subnet_id" {
  type = string
}
variable "app_subnet_id" {
  type = string
}
variable "db_subnet_id" {
  type = string
}
variable "app_port" {
  type    = number
  default = 8080
}
