# ---------- security groups ----------
resource "aws_security_group" "web_sg" {
  name   = "three-tier-web-sg"
  vpc_id = var.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# app_sg lets anything inside the VPC reach the app port.
resource "aws_security_group" "app_sg" {
  name   = "three-tier-app-sg"
  vpc_id = var.vpc_id
  ingress {
    from_port   = var.app_port
    to_port     = var.app_port
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# db_sg lets only the app tier reach the database port. The web server is not
# in app_sg, so its connection to the database stops here.
resource "aws_security_group" "db_sg" {
  name   = "three-tier-db-sg"
  vpc_id = var.vpc_id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app_sg.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---------- instances ----------
resource "aws_instance" "web" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = var.public_subnet_id
  vpc_security_group_ids = [aws_security_group.web_sg.id]
  tags                   = { Name = "web" }
}
resource "aws_instance" "app" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = var.app_subnet_id
  vpc_security_group_ids = [aws_security_group.app_sg.id]
  tags                   = { Name = "app" }
}
resource "aws_instance" "db" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = var.db_subnet_id
  vpc_security_group_ids = [aws_security_group.db_sg.id]
  tags                   = { Name = "db" }
}
