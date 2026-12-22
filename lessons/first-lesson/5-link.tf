# The town: a private network of your own
resource "aws_vpc" "town" {
  cidr_block = "10.0.0.0/16"
}

# A neighbourhood inside the town
resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.town.id
  cidr_block = "10.0.1.0/24"

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}

# The turnstile on the server's door: anything may leave, nothing may come in
resource "aws_security_group" "web" {
  vpc_id = aws_vpc.town.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# The server
resource "aws_instance" "web" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]

  tags = { Name = "web" }
}

# The town gate: connects the town to the internet
resource "aws_internet_gateway" "gate" {
  vpc_id = aws_vpc.town.id
}

# The road signs: anything for the internet goes to the gate
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.town.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.gate.id
  }
}

# Puts the road signs up in the neighbourhood
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}
