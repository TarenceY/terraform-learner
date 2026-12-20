variable "vpc_cidr" {
  description = "Address range of the whole VPC; the network module cuts its subnets from it."
  type        = string
}

variable "app_port" {
  description = "The port the app tier listens on."
  type        = number
  default     = 8080
}
